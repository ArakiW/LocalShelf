#!/usr/bin/env python3
"""
Windows/backend/api/media_system_service.py

Safe OS integration (Explorer reveal & external media players), ADR-001 path
containment, root registration, collection export, transcoder enqueueing,
and subtitle WebVTT conversion for LocalShelf Windows (v1.4.0).
"""

import os
import re
import shutil
import subprocess
from typing import Dict, List, Optional

from api.http_utils import (
    BadRequestError,
    ConflictError,
    ForbiddenError,
    NotFoundError,
    ServiceUnavailableError,
    parse_body_float,
)
from core.library_scanner import (
    AUDIO_EXTENSIONS,
    PHOTO_EXTENSIONS,
    SUBPROCESS_FLAGS,
    SUBTITLE_EXTENSIONS,
    VIDEO_EXTENSIONS,
    fmt_timestamp,
    stable_id,
)

# SEC-01: Strict allowlist of non-executable media & document extensions permitted for os.startfile / players
SAFE_OPEN_EXTENSIONS = frozenset(
    PHOTO_EXTENSIONS
    | VIDEO_EXTENSIONS
    | AUDIO_EXTENSIONS
    | SUBTITLE_EXTENSIONS
    | {".vtt", ".nfo", ".pdf", ".csv", ".gpx", ".kml", ".json", ".txt"}
)


def discover_external_players() -> List[Dict]:
    players = [{"id": "default", "name": "Windows Default App", "path": None, "supportsSeek": False}]
    candidates = [
        (
            "mpv",
            "mpv Player",
            [
                "mpv",
                r"C:\Program Files\mpv\mpv.exe",
                r"C:\mpv\mpv.exe",
                os.path.join(os.environ.get("LOCALAPPDATA", ""), r"Microsoft\WinGet\Links\mpv.exe"),
            ],
            True,
        ),
        (
            "vlc",
            "VLC Media Player",
            [
                "vlc",
                r"C:\Program Files\VideoLAN\VLC\vlc.exe",
                r"C:\Program Files (x86)\VideoLAN\VLC\vlc.exe",
            ],
            True,
        ),
        (
            "potplayer",
            "PotPlayer",
            [
                r"C:\Program Files\DAUM\PotPlayer\PotPlayerMini64.exe",
                r"C:\Program Files\DAUM\PotPlayer\PotPlayerMini.exe",
            ],
            False,
        ),
        (
            "mpc",
            "MPC-HC / MPC-BE",
            [
                r"C:\Program Files\MPC-HC\mpc-hc64.exe",
                r"C:\Program Files\MPC-BE x64\mpc-be64.exe",
            ],
            False,
        ),
    ]
    for pid, name, paths, seeks in candidates:
        found = None
        for p in paths:
            if not p:
                continue
            if os.path.sep not in p and "/" not in p:
                w = shutil.which(p)
                if w:
                    found = w
                    break
            elif os.path.isfile(p):
                found = p
                break
        if found:
            players.append({"id": pid, "name": name, "path": found, "supportsSeek": seeks})
    return players


def _norm_real_dir(path: str) -> str:
    return os.path.normcase(os.path.realpath(path)).rstrip("\\/")


def is_path_allowed_for_os_action(state, target_path: str) -> bool:
    """
    Strictly allow OS reveal/open ONLY on files whose real path (symlinks/junctions resolved)
    lives inside registered roots, catalog exports/uploads, or bundled fixtures (SEC-01).
    """
    norm = _norm_real_dir(target_path)
    allowed_prefixes = [
        _norm_real_dir(state.storage_mgr.catalog_dir),
        _norm_real_dir(state.fixtures_dir),
    ]
    for r in state.catalog_db.list_roots():
        allowed_prefixes.append(_norm_real_dir(r["path"]))
    for prefix in allowed_prefixes:
        if not prefix:
            continue
        if norm == prefix or norm.startswith(prefix + os.sep):
            return True
    return False


def resolve_allowed_path(state, body: Dict) -> Optional[str]:
    """Resolves a target path from resourceId or path and enforces containment on BOTH (SEC-01)."""
    if body.get("resourceId"):
        res = state.catalog_db.get_resource(body["resourceId"])
        if not res:
            return None
        resolved = os.path.realpath(res["file_path"])
        if is_path_allowed_for_os_action(state, resolved):
            return resolved
        raise ForbiddenError("Resource path is outside registered library roots and catalog")
    p = body.get("path")
    if p:
        resolved = os.path.realpath(str(p))
        if is_path_allowed_for_os_action(state, resolved):
            return resolved
        raise ForbiddenError("Path is outside registered library roots and catalog")
    return None


def system_reveal(state, body: Dict) -> Dict:
    target = resolve_allowed_path(state, body)
    if not target or not os.path.exists(target):
        raise NotFoundError("File or folder not found")
    if os.name == "nt":
        if os.path.isdir(target):
            subprocess.Popen(["explorer", target])
        else:
            subprocess.Popen(["explorer", f"/select,{target}"])
        return {"status": "REVEALED", "path": target}
    return {"status": "UNSUPPORTED_OS", "path": target}


def system_open(state, body: Dict) -> Dict:
    target = resolve_allowed_path(state, body)
    if not target or not os.path.isfile(target):
        raise NotFoundError("File not found")
    # SEC-01: Block executable / script extensions before launching OS handler or external players
    ext = os.path.splitext(target)[1].lower()
    if ext not in SAFE_OPEN_EXTENSIONS:
        raise ForbiddenError(f"Opening file type '{ext or '(none)'}' is not permitted")

    player_id = (body.get("player") or "default").lower()
    start_sec = parse_body_float(body.get("startSeconds"), "startSeconds", default=0.0)
    players = {p["id"]: p for p in discover_external_players()}
    chosen = players.get(player_id)
    if chosen and chosen.get("path"):
        cmd = [chosen["path"]]
        if player_id == "mpv" and start_sec > 1.0:
            cmd.append(f"--start={int(start_sec)}")
        elif player_id == "vlc" and start_sec > 1.0:
            cmd.append(f"--start-time={int(start_sec)}")
        cmd.append(target)
        subprocess.Popen(cmd, creationflags=SUBPROCESS_FLAGS)
        return {"status": "LAUNCHED", "player": chosen["name"], "path": target}
    if os.name == "nt":
        os.startfile(target)
        return {"status": "LAUNCHED", "player": "Windows Default App", "path": target}
    raise BadRequestError("No player available")


def add_root(state, body: Dict) -> Dict:
    """Registers a read-only media root with realpath + bidirectional overlap protection (SEC-04)."""
    raw = (body.get("path") or "").strip().strip('"')
    if not raw:
        raise BadRequestError("path is required")
    folder = os.path.abspath(state.storage_mgr.normalize_windows_path(raw) if os.name == "nt" else raw)
    if not os.path.isdir(folder):
        raise BadRequestError(f"Not a folder: {folder}")

    catalog_real = _norm_real_dir(state.storage_mgr.catalog_dir)
    folder_real = _norm_real_dir(folder)
    if folder_real == catalog_real or folder_real.startswith(catalog_real + os.sep):
        raise BadRequestError("The catalog folder cannot be added as a library")

    for r in state.catalog_db.list_roots():
        existing_real = _norm_real_dir(r["path"])
        if folder_real == existing_real or folder_real.startswith(existing_real + os.sep):
            raise ConflictError(f"Already covered by library folder {r['path']}")
        if existing_real.startswith(folder_real + os.sep):
            raise ConflictError(
                f"Folder contains existing library root {r['path']}; remove the subfolder root first to avoid duplicate indexing"
            )

    root_id = stable_id("root", folder)
    root = state.catalog_db.add_root(root_id, folder)
    state.invalidate_hot_caches()
    state.scanner.request_scan(root["id"])
    return {
        "status": "ADDED",
        "root": {"id": root["id"], "path": folder},
        "scan": state.scanner.get_status(),
    }


def _safe_filename_segment(name: str, fallback: str = "item") -> str:
    cleaned = re.sub(r"[^A-Za-z0-9\u4e00-\u9fff._-]+", "_", str(name or "")).strip("_.")[:48]
    return cleaned or fallback


def export_collection(state, body: Dict) -> Dict:
    """
    ADR-001 safe read-only export: copies collection files into LocalShelfCatalog/exports/.
    Supports single-file assets (photos/films) AND multi-file albums (`track`) & series (`episode`) (BUG-02).
    """
    col_id = (body.get("collectionId") or "").strip()
    if not col_id:
        raise BadRequestError("collectionId is required")
    cols = {c["id"]: c for c in state.catalog_db.list_collections()}
    col = cols.get(col_id)
    if not col:
        raise NotFoundError("Unknown collection")
    asset_ids = sorted(state.catalog_db.get_collection_asset_ids(col_id))
    if not asset_ids:
        raise BadRequestError("Collection is empty")

    safe_name = _safe_filename_segment(col["name"], "collection")
    out_dir = os.path.join(state.storage_mgr.catalog_dir, "exports", f"collection_{safe_name}_{col_id[-6:]}")
    os.makedirs(out_dir, exist_ok=True)
    exported = 0
    total_bytes = 0
    single_order = {"primaryOriginal": 0, "birdSource": 1, "alternateEdition": 2, "rawComponent": 3}

    def _copy_one(r: Dict, dest_dir: str) -> None:
        nonlocal exported, total_bytes
        src = r["file_path"]
        if not os.path.isfile(src):
            return
        fname = os.path.basename(src)
        dst = os.path.join(dest_dir, fname)
        if os.path.exists(dst):
            stem, ext = os.path.splitext(fname)
            dst = os.path.join(dest_dir, f"{stem}_{r['id'][:6]}{ext}")
        shutil.copy2(src, dst)
        exported += 1
        total_bytes += os.path.getsize(dst)

    for aid in asset_ids:
        all_res = state.catalog_db.get_resources_for_asset(aid)
        if not all_res:
            continue
        single_res = [r for r in all_res if r["role"] in single_order]
        if single_res:
            chosen = sorted(single_res, key=lambda x: single_order[x["role"]])[0]
            _copy_one(chosen, out_dir)
            continue
        multi_res = [r for r in all_res if r["role"] in ("track", "episode")]
        if multi_res:
            pl = state.catalog_db.get_payload(aid) or {}
            sub_name = _safe_filename_segment(pl.get("title") or aid, aid[-8:])
            sub_dir = os.path.join(out_dir, sub_name)
            os.makedirs(sub_dir, exist_ok=True)
            for r in sorted(multi_res, key=lambda x: os.path.basename(x["file_path"]).lower()):
                _copy_one(r, sub_dir)

    return {
        "status": "EXPORTED",
        "collectionId": col_id,
        "collectionName": col["name"],
        "exportedCount": exported,
        "totalBytes": total_bytes,
        "outputDir": out_dir,
    }


def enqueue_transcode(state, body: Dict) -> Dict:
    preset_id = body.get("presetId")
    if not preset_id:
        raise BadRequestError("presetId is required")
    source_path = body.get("sourcePath")
    asset_id = body.get("assetId")
    res_id = body.get("resourceId")
    title = body.get("title")
    if not source_path and res_id:
        res = state.catalog_db.get_resource(res_id)
        if not res:
            raise NotFoundError("Unknown resource")
        source_path = res["file_path"]
        asset_id = asset_id or res["asset_id"]
    if not source_path:
        raise BadRequestError("resourceId or sourcePath is required")
    try:
        return state.transcoder.enqueue_job(
            source_path=source_path,
            preset_id=preset_id,
            title=title,
            asset_id=asset_id,
            resource_id=res_id,
            output_dir=body.get("outputDir") or None,
        )
    except (ValueError, FileNotFoundError) as exc:
        raise BadRequestError(str(exc))
    except RuntimeError as exc:
        raise ServiceUnavailableError(str(exc))


def subtitles_to_vtt(state, path: str) -> str:
    lines = ["WEBVTT", ""]
    for c in state.media_parser.parse_subtitles(path):
        def ts(sec: float) -> str:
            ms = int(round((sec - int(sec)) * 1000))
            return f"{fmt_timestamp(sec)}.{ms:03d}"

        lines.append(f"{ts(c['timestampSeconds'])} --> {ts(max(c['endSeconds'], c['timestampSeconds'] + 0.5))}")
        lines.append(c["text"])
        lines.append("")
    return "\n".join(lines)


def parse_vtt_cues(vtt_text: str) -> List[Dict]:
    """Parses WebVTT cues into [{timestamp, seconds, text}] for FTS5 indexing."""
    cues = []
    blocks = re.split(r"\r?\n\r?\n+", vtt_text or "")
    ts_re = re.compile(r"(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})\s*-->")
    tag_re = re.compile(r"<[^>]+>|\{[^}]+\}")
    for blk in blocks:
        lines = [ln.strip() for ln in blk.splitlines() if ln.strip()]
        if not lines:
            continue
        ts_line_idx = -1
        m = None
        for idx, ln in enumerate(lines[:2]):
            m = ts_re.search(ln)
            if m:
                ts_line_idx = idx
                break
        if ts_line_idx < 0 or m is None:
            continue
        hh = int(m.group(1) or 0)
        mm = int(m.group(2))
        ss = int(m.group(3))
        sec = hh * 3600 + mm * 60 + ss
        text = " ".join(lines[ts_line_idx + 1 :])
        text = tag_re.sub("", text).strip()
        if not text:
            continue
        cues.append(
            {
                "timestamp": f"{hh:02d}:{mm:02d}:{ss:02d}",
                "seconds": float(sec),
                "text": text,
            }
        )
    return cues
