#!/usr/bin/env python3
"""
Windows/backend/core/library_scanner.py

Read-only library scanner for LocalShelf Windows.
Walks user-registered folders and builds catalog payloads for:
1. Photos (RAW + JPEG/HEIC + Live Photo pairing, bursts, EXIF, GPS).
2. Films (filename edition tags, multi-edition grouping, camera clip detection, Kodi .nfo, .srt/.ass).
3. TV / anime series (episode naming, tvshow.nfo, posters, video frame fallback).
4. Music albums (mutagen tags, sample rate, bit depth, embedded or folder cover art).

ADR-001: source folders are only ever opened for reading. Thumbnails and the catalog
live exclusively under the catalog directory (%LOCALAPPDATA%\\LocalShelfCatalog).
"""

import io
import logging
import mmap
import os
import re
import json
import time
import shutil
import hashlib
import threading
import traceback
import subprocess
from collections import defaultdict
from datetime import datetime
from typing import Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)

from PIL import Image, ImageOps

try:
    import pillow_heif
    pillow_heif.register_heif_opener()
except Exception:
    pass

from core.photo_pairing import PhotoPairingEngine, RAW_EXTENSIONS, IMAGE_EXTENSIONS

try:
    import mutagen
except ImportError:
    mutagen = None

VIDEO_EXTENSIONS = {".mkv", ".mp4", ".m4v", ".avi", ".mov", ".ts", ".m2ts", ".webm", ".wmv", ".flv", ".mpg", ".mpeg"}
BROWSER_PLAYABLE_VIDEO = {".mp4", ".m4v", ".webm", ".mov"}
AUDIO_EXTENSIONS = {".flac", ".mp3", ".m4a", ".aac", ".ogg", ".opus", ".wav", ".aif", ".aiff", ".dsf", ".dff", ".ape", ".wv", ".alac"}
BROWSER_PLAYABLE_AUDIO = {".flac", ".mp3", ".m4a", ".aac", ".ogg", ".opus", ".wav"}
SUBTITLE_EXTENSIONS = {".srt", ".ass", ".ssa"}
PHOTO_EXTENSIONS = RAW_EXTENSIONS | IMAGE_EXTENSIONS

SKIP_DIR_NAMES = {"$recycle.bin", "system volume information", "@eadir", "#recycle", "node_modules", ".git",
                  "localshelfcatalog", "windowsapps", "$windows.~bt", "$windows.~ws"}
LIVE_PHOTO_MAX_BYTES = 60 * 1024 * 1024
POSTER_NAMES = ["poster", "folder", "cover", "front", "fanart", "landscape", "thumb", "banner"]
SEASON_DIR_RE = re.compile(r"(?i)^(season\s*\d+|s\d{1,2}|specials?|第.{1,3}季)$")
CAMERA_CLIP_RE = re.compile(
    r"(?i)^(DSC\d+|C\d{4,}|IMG_\d+|VID_\d+|PXL_\d+|MVI_\d+|MOV_\d+|DJI_\d+|GOPR\d+|GX\d+|GH\d+|"
    r"MAH\d+|S\d{4,}|ICE_\d+|WX_camera|mmexport|WeChat_\d+|20\d{6}_\d{6}|clip[-_\s]?\d+)"
)
THUMB_SIZES = (160, 320, 480, 720, 1080)
ID3_FRAME_NAMES = {"tit2": "title", "tpe1": "artist", "tpe2": "albumartist", "talb": "album", "trck": "tracknumber",
                   "tpos": "discnumber", "tdrc": "date", "tcon": "genre"}

SUBPROCESS_FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def find_ffmpeg_tool(name: str) -> Optional[str]:
    found = shutil.which(name)
    if found:
        return found
    # Check common WinGet / Chocolatey / scoop locations on Windows
    local_app = os.environ.get("LOCALAPPDATA", "")
    candidates = [
        os.path.join(local_app, "Microsoft", "WinGet", "Links", f"{name}.exe"),
        rf"C:\ffmpeg\bin\{name}.exe",
        rf"C:\Program Files\ffmpeg\bin\{name}.exe",
    ]
    for c in candidates:
        if c and os.path.isfile(c):
            return c
    return None


def stable_id(prefix: str, *parts: str) -> str:
    key = "|".join(os.path.normcase(os.path.abspath(p)) if os.sep in p or "/" in p else p for p in parts)
    return f"{prefix}_{hashlib.sha1(key.encode('utf-8', 'surrogatepass')).hexdigest()[:20]}"


def resource_id(path: str) -> str:
    return stable_id("res", path)


def media_url(res_id: str) -> str:
    return f"/api/media?id={res_id}"


def thumb_url(res_id: str, size: int = 480) -> str:
    return f"/api/thumb?id={res_id}&size={size}"


def fmt_duration(seconds: Optional[float]) -> str:
    if not seconds:
        return "--:--"
    seconds = int(round(seconds))
    h, rem = divmod(seconds, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def fmt_timestamp(seconds: float) -> str:
    seconds = int(seconds)
    h, rem = divmod(seconds, 3600)
    m, s = divmod(rem, 60)
    return f"{h:02d}:{m:02d}:{s:02d}"


def _safe_date_str(ts: Optional[float]) -> str:
    if not ts:
        return ""
    try:
        return datetime.fromtimestamp(float(ts)).strftime("%Y-%m-%d")
    except (OSError, OverflowError, ValueError, TypeError):
        return ""


def has_cjk(text: str) -> bool:
    return any('一' <= c <= '鿿' or '぀' <= c <= 'ヿ' or '가' <= c <= '힯' for c in text)


def is_camera_clip_filename(filename: str) -> bool:
    stem = os.path.splitext(os.path.basename(filename))[0]
    return bool(CAMERA_CLIP_RE.match(stem))


def edition_group_key(title: str, year: Optional[int]) -> str:
    norm = re.sub(r"[^0-9a-z぀-ヿ一-鿿]+", "", (title or "").lower())
    return f"{norm}:{year or ''}" if norm else ""


# ----------------------------------------------------------------------
# Media probing (ffprobe) & Video keyframe extraction (ffmpeg)
# ----------------------------------------------------------------------

def probe_media_file(path: str) -> Optional[Dict]:
    """Probes video/audio container using ffprobe (strictly read-only)."""
    ffprobe = find_ffmpeg_tool("ffprobe")
    if not ffprobe or not os.path.isfile(path):
        return None
    try:
        out = subprocess.check_output(
            [
                ffprobe, "-v", "quiet", "-print_format", "json",
                "-show_format", "-show_streams", path,
            ],
            stderr=subprocess.DEVNULL,
            timeout=12,
            creationflags=SUBPROCESS_FLAGS,
        )
        raw = json.loads(out.decode("utf-8", errors="replace"))
    except Exception:
        return None

    fmt = raw.get("format") or {}
    streams = raw.get("streams") or []
    video_streams = []
    audio_streams = []
    subtitle_streams = []

    for s in streams:
        ctype = s.get("codec_type")
        tags = s.get("tags") or {}
        if ctype == "video" and s.get("disposition", {}).get("attached_pic", 0) == 0:
            pix = s.get("pix_fmt") or ""
            transfer = s.get("color_transfer") or ""
            hdr = None
            if transfer in ("smpte2084", "arib-std-b67"):
                hdr = "HLG" if transfer == "arib-std-b67" else "HDR10"
            for sd in s.get("side_data_list") or []:
                if "dolby vision" in str(sd.get("side_data_type", "")).lower():
                    hdr = "Dolby Vision"
            fps_str = s.get("avg_frame_rate") or s.get("r_frame_rate") or ""
            fps = None
            if "/" in fps_str:
                try:
                    n, d = fps_str.split("/")
                    if float(d) > 0:
                        fps = round(float(n) / float(d), 2)
                except Exception:
                    pass
            video_streams.append({
                "index": s.get("index"),
                "codec": (s.get("codec_name") or "").upper(),
                "profile": s.get("profile"),
                "width": s.get("width"),
                "height": s.get("height"),
                "pixFmt": pix,
                "hdr": hdr,
                "fps": fps,
                "bitrate": int(s["bit_rate"]) if str(s.get("bit_rate", "")).isdigit() else None,
            })
        elif ctype == "audio":
            audio_streams.append({
                "index": s.get("index"),
                "codec": (s.get("codec_name") or "").upper(),
                "channels": s.get("channels"),
                "channelLayout": s.get("channel_layout"),
                "sampleRate": int(s["sample_rate"]) if str(s.get("sample_rate", "")).isdigit() else None,
                "language": tags.get("language") or tags.get("LANGUAGE"),
                "title": tags.get("title") or tags.get("TITLE"),
                "bitrate": int(s["bit_rate"]) if str(s.get("bit_rate", "")).isdigit() else None,
            })
        elif ctype == "subtitle":
            subtitle_streams.append({
                "index": s.get("index"),
                "codec": (s.get("codec_name") or "").upper(),
                "language": tags.get("language") or tags.get("LANGUAGE"),
                "title": tags.get("title") or tags.get("TITLE"),
            })

    duration = None
    try:
        if fmt.get("duration"):
            duration = float(fmt["duration"])
    except Exception:
        pass
    bitrate = None
    try:
        if fmt.get("bit_rate"):
            bitrate = int(fmt["bit_rate"])
    except Exception:
        pass

    return {
        "formatName": fmt.get("format_name"),
        "durationSeconds": duration,
        "durationDisplay": fmt_duration(duration) if duration else None,
        "sizeBytes": int(fmt["size"]) if str(fmt.get("size", "")).isdigit() else os.path.getsize(path),
        "bitrate": bitrate,
        "video": video_streams,
        "audio": audio_streams,
        "subtitles": subtitle_streams,
    }


def extract_video_frame(video_path: str, size: int) -> Optional[Image.Image]:
    """Extracts a single representative JPEG frame from a video file using ffmpeg (read-only)."""
    ffmpeg = find_ffmpeg_tool("ffmpeg")
    if not ffmpeg or not os.path.isfile(video_path):
        return None
    # Try seeking 12s in first (avoids black title frames), fallback to 1s for short camera clips
    for seek in ("12", "1", "0"):
        try:
            proc = subprocess.run(
                [
                    ffmpeg, "-hide_banner", "-loglevel", "error",
                    "-ss", seek, "-i", video_path,
                    "-frames:v", "1",
                    "-vf", f"scale='min({size},iw)':-2",
                    "-f", "image2pipe", "-vcodec", "mjpeg", "-q:v", "4", "pipe:1",
                ],
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                timeout=10,
                creationflags=SUBPROCESS_FLAGS,
            )
            if proc.returncode == 0 and proc.stdout:
                img = Image.open(io.BytesIO(proc.stdout))
                img.load()
                return img
        except Exception:
            continue
    return None


# ----------------------------------------------------------------------
# Thumbnails (written only to the catalog directory)
# ----------------------------------------------------------------------

class _MmapSliceReader:
    """Zero-copy read-only file-like window into an mmap object starting at `start`."""

    def __init__(self, mm: mmap.mmap, start: int, length: int):
        self._mm = mm
        self._start = start
        self._len = max(0, length - start)
        self._pos = 0

    def tell(self) -> int:
        return self._pos

    def seek(self, offset: int, whence: int = io.SEEK_SET) -> int:
        if whence == io.SEEK_SET:
            new_pos = offset
        elif whence == io.SEEK_CUR:
            new_pos = self._pos + offset
        elif whence == io.SEEK_END:
            new_pos = self._len + offset
        else:
            raise ValueError(f"Unsupported whence: {whence}")
        self._pos = max(0, min(self._len, new_pos))
        return self._pos

    def read(self, size: int = -1) -> bytes:
        if self._pos >= self._len:
            return b""
        if size is None or size < 0:
            end = self._len
        else:
            end = min(self._len, self._pos + size)
        chunk = self._mm[self._start + self._pos : self._start + end]
        self._pos = end
        return chunk


def extract_embedded_jpeg(path: str) -> Optional[Image.Image]:
    """Most RAW containers (ARW, NEF, DNG, CR3, ORF, RW2) embed full-size JPEG previews; pick the largest."""
    try:
        file_size = os.path.getsize(path)
        if file_size <= 0:
            return None
        with open(path, "rb") as f:
            with mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as mm:
                best, best_px = None, 0
                pos, tried = 0, 0
                while tried < 12:
                    pos = mm.find(b"\xff\xd8\xff", pos)
                    if pos < 0:
                        break
                    tried += 1
                    try:
                        reader = _MmapSliceReader(mm, pos, file_size)
                        img = Image.open(reader)
                        px = img.size[0] * img.size[1]
                        if px > best_px:
                            img.load()
                            best, best_px = img, px
                        else:
                            img.close()
                    except Exception:
                        pass
                    pos += 3
                return best
    except OSError:
        return None


def extract_audio_cover(path: str) -> Optional[Image.Image]:
    if mutagen is None:
        return None
    try:
        f = mutagen.File(path)
    except Exception:
        return None
    if f is None:
        return None
    raw = None
    try:
        if hasattr(f, "pictures") and f.pictures:  # FLAC
            raw = f.pictures[0].data
        elif f.tags is not None:
            tags = f.tags
            if hasattr(tags, "getall"):  # ID3
                apics = tags.getall("APIC")
                if apics:
                    raw = apics[0].data
            if raw is None and "covr" in tags:  # MP4
                raw = bytes(tags["covr"][0])
            if raw is None and "metadata_block_picture" in tags:  # Ogg
                import base64
                from mutagen.flac import Picture
                raw = Picture(base64.b64decode(tags["metadata_block_picture"][0])).data
    except Exception:
        raw = None
    if not raw:
        return None
    try:
        img = Image.open(io.BytesIO(raw))
        img.load()
        return img
    except Exception:
        return None


def open_image_any(path: str, max_size: Optional[int] = None) -> Optional[Image.Image]:
    """Opens a photo, RAW (embedded preview), audio (cover art), or video (ffmpeg keyframe)."""
    ext = os.path.splitext(path)[1].lower()
    if ext in AUDIO_EXTENSIONS:
        return extract_audio_cover(path)
    if ext in VIDEO_EXTENSIONS:
        return extract_video_frame(path, max_size or 480)
    if ext in RAW_EXTENSIONS:
        img = extract_embedded_jpeg(path)
    else:
        try:
            img = Image.open(path)
            if max_size and img.format == "JPEG":
                img.draft("RGB", (max_size, max_size))
            img.load()
        except Exception:
            img = None
    if img is None:
        return None
    try:
        img = ImageOps.exif_transpose(img)
    except Exception:
        pass
    return img


def make_thumbnail(source_path: str, cache_dir: str, res_id: str, size: int) -> Optional[str]:
    size = min(THUMB_SIZES, key=lambda s: abs(s - size))
    os.makedirs(cache_dir, exist_ok=True)
    cache_path = os.path.join(cache_dir, f"{res_id}_{size}.jpg")
    try:
        src_mtime = os.path.getmtime(source_path)
    except OSError:
        return None
    if os.path.exists(cache_path) and os.path.getmtime(cache_path) >= src_mtime:
        return cache_path
    img = open_image_any(source_path, max_size=size)
    if img is None:
        return None
    img = img.convert("RGB")
    img.thumbnail((size, size), Image.Resampling.LANCZOS)
    tmp = f"{cache_path}.{os.getpid()}.{threading.get_ident()}.tmp"
    try:
        img.save(tmp, "JPEG", quality=85)
        os.replace(tmp, cache_path)
    except Exception:
        try:
            if os.path.exists(tmp):
                os.remove(tmp)
        except OSError:
            pass
        raise
    return cache_path


def extract_embedded_subtitle_vtt(video_path: str, stream_idx: int, cache_dir: str, res_id: str) -> Optional[str]:
    """
    On-demand read-only extraction of an embedded text subtitle stream (MKV/MP4 SRT/ASS/WebVTT)
    via local ffmpeg, cached atomically inside LocalShelfCatalog/subcache/ (strictly ADR-001 compliant).
    """
    ffmpeg = find_ffmpeg_tool("ffmpeg")
    if not ffmpeg or not os.path.isfile(video_path):
        return None
    os.makedirs(cache_dir, exist_ok=True)
    cache_path = os.path.join(cache_dir, f"{res_id}_s{stream_idx}.vtt")
    try:
        src_mtime = os.path.getmtime(video_path)
        if os.path.isfile(cache_path) and os.path.getmtime(cache_path) >= src_mtime:
            with open(cache_path, "r", encoding="utf-8", errors="replace") as f:
                return f.read()
    except OSError:
        pass
    tmp_path = f"{cache_path}.{os.getpid()}.{threading.get_ident()}.tmp.vtt"
    cmd = [
        ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
        "-i", video_path,
        "-map", f"0:s:{max(0, int(stream_idx))}",
        "-f", "webvtt",
        tmp_path,
    ]
    try:
        r = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=25, creationflags=SUBPROCESS_FLAGS)
        if r.returncode == 0 and os.path.isfile(tmp_path) and os.path.getsize(tmp_path) > 6:
            os.replace(tmp_path, cache_path)
            with open(cache_path, "r", encoding="utf-8", errors="replace") as f:
                return f.read()
    except Exception as exc:
        logger.debug("Embedded subtitle extraction failed for %s stream %s: %s", video_path, stream_idx, exc)
    finally:
        try:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)
        except OSError:
            pass
    return None


# ----------------------------------------------------------------------
# Scanner (Full + Directory-Mtime Incremental Fast Rescan)
# ----------------------------------------------------------------------

class LibraryScanner:
    def __init__(self, db, catalog_dir: str, media_parser):
        self.db = db
        self.catalog_dir = catalog_dir
        self.parser = media_parser
        self.photo_engine = PhotoPairingEngine()
        self._queue: List[Tuple[str, bool]] = []
        self._cv = threading.Condition()
        self.status = {"state": "idle", "rootId": None, "path": None, "phase": None,
                       "filesSeen": 0, "startedAt": None, "finishedAt": None, "error": None, "queued": []}
        threading.Thread(target=self._worker, daemon=True, name="library-scanner").start()

    def request_scan(self, root_id: str, force_full: bool = False):
        with self._cv:
            queued_ids = [rid for rid, _ in self._queue]
            if root_id not in queued_ids and self.status.get("rootId") != root_id:
                self._queue.append((root_id, bool(force_full)))
            self.status["queued"] = [rid for rid, _ in self._queue]
            self._cv.notify()

    def get_status(self) -> Dict:
        with self._cv:
            return dict(self.status)

    def _worker(self):
        while True:
            with self._cv:
                while not self._queue:
                    self._cv.wait()
                root_id, force_full = self._queue.pop(0)
                self.status["queued"] = [rid for rid, _ in self._queue]
            root = self.db.get_root(root_id)
            if not root:
                continue
            self._set(state="scanning", rootId=root_id, path=root["path"], phase="walking",
                      filesSeen=0, startedAt=time.time(), finishedAt=None, error=None)
            try:
                mode_used, summary = self.scan_and_commit_root(root_id, root["path"], force_full=force_full)
                summary["scanMode"] = mode_used
                self._set(state="idle", phase=None, finishedAt=time.time(), lastSummary=summary)
            except Exception as e:
                traceback.print_exc()
                self._set(state="idle", phase=None, finishedAt=time.time(), error=str(e))
            finally:
                with self._cv:
                    self.status["rootId"] = None

    def _set(self, **kw):
        with self._cv:
            self.status.update(kw)

    def scan_and_commit_root(self, root_id: str, root_path: str, force_full: bool = False) -> Tuple[str, Dict]:
        """
        Walks `root_path` and commits to SQLite.
        If `dir_scan_cache` exists for this root and `force_full` is False, skips unchanged
        directories (matching dir_mtime + file count) for 10x faster incremental rescans!
        """
        started = time.time()
        if not os.path.isdir(root_path):
            raise FileNotFoundError(f"Folder not reachable: {root_path}")
        catalog_real = os.path.normcase(os.path.realpath(self.catalog_dir)).rstrip("\\/")
        catalog_prefix = catalog_real + os.sep

        dirs: Dict[str, List[os.DirEntry]] = {}
        dir_sigs: Dict[str, Tuple[float, int]] = {}
        seen = 0
        errors = 0
        stack = [root_path]
        while stack:
            current = stack.pop()
            cur_real = os.path.normcase(os.path.realpath(current)).rstrip("\\/")
            if cur_real == catalog_real or cur_real.startswith(catalog_prefix):
                continue
            try:
                dir_mt = os.path.getmtime(current)
                with os.scandir(current) as it:
                    entries = list(it)
            except OSError:
                errors += 1
                continue
            files = []
            for e in entries:
                name = e.name
                try:
                    if e.is_dir(follow_symlinks=False):
                        if name.startswith(".") or name.lower() in SKIP_DIR_NAMES:
                            continue
                        stack.append(e.path)
                    elif e.is_file(follow_symlinks=False):
                        if not name.startswith(".") and not name.startswith("._"):
                            files.append(e)
                except OSError:
                    errors += 1
            if files:
                dirs[current] = files
                dir_sigs[current] = (dir_mt, len(files))
                seen += len(files)
                self._set(filesSeen=seen)

        prev_sigs = {} if force_full else self.db.get_dir_scan_cache(root_id)
        # Incremental fast path applies when we have prior dir cache and only photo/film dirs changed (or nothing changed!)
        can_incremental = bool(prev_sigs) and not force_full
        dirty_dirs: List[str] = []
        deleted_dirs: List[str] = [dp for dp in prev_sigs if dp not in dir_sigs]
        skipped_dirs = 0

        if can_incremental:
            combined_check = getattr(self.db, "root_needs_full_rescan", None)
            if callable(combined_check):
                if combined_check(root_id, deleted_dirs):
                    can_incremental = False
            else:
                # Fallback if running against an older CatalogDatabase without root_needs_full_rescan
                if self._root_has_legacy_null_dir_paths(root_id):
                    can_incremental = False
                elif deleted_dirs and self._deleted_dirs_affect_series_or_albums(root_id, deleted_dirs):
                    can_incremental = False

        if can_incremental:
            for dp, sig in dir_sigs.items():
                old = prev_sigs.get(dp)
                if old and abs(old[0] - sig[0]) < 1e-3 and old[1] == sig[1]:
                    skipped_dirs += 1
                else:
                    dirty_dirs.append(dp)
            # If any dirty dir contains audio/series-like files, fall back to full rebuild so multi-dir series/albums stay exact
            for dp in dirty_dirs:
                exts = {os.path.splitext(e.name)[1].lower() for e in dirs.get(dp, [])}
                if exts & AUDIO_EXTENSIONS:
                    can_incremental = False
                    break

        if can_incremental:
            self._set(phase=f"incremental sync ({len(dirty_dirs)} changed, {skipped_dirs} unchanged)")
            photos: List[Dict] = []
            films: List[Dict] = []
            episodes: List[Dict] = []
            tracks: List[Dict] = []
            for d in dirty_dirs:
                try:
                    self._classify_directory(d, dirs[d], photos, films, episodes, tracks, root_id=root_id)
                except Exception:
                    errors += 1
                    traceback.print_exc()
            # If dirty dirs yielded TV episodes, do full rebuild so season grouping stays exact
            if episodes or tracks:
                can_incremental = False
            else:
                new_assets: List[Dict] = []
                for a in photos + films:
                    a["dirPath"] = a.get("payload", {}).get("folderPath") or ""
                    new_assets.append(a)
                summary = {
                    "incremental": True,
                    "changedDirs": len(dirty_dirs),
                    "deletedDirs": len(deleted_dirs),
                    "skippedDirs": skipped_dirs,
                    "updatedAssets": len(new_assets),
                    "filesSeen": seen,
                    "errors": errors,
                    "durationSeconds": round(time.time() - started, 2),
                }
                self._set(phase="writing catalog")
                self.db.apply_incremental_root_updates(root_id, dirty_dirs, deleted_dirs, new_assets, dir_sigs, summary)
                return "incremental", summary

        # Full scan path
        self._set(phase="parsing media")
        photos = []
        films = []
        episodes = []
        tracks = []
        for d, entries in dirs.items():
            try:
                self._classify_directory(d, entries, photos, films, episodes, tracks, root_id=root_id)
            except Exception:
                errors += 1
                traceback.print_exc()

        assets: List[Dict] = []
        for a in photos + films:
            a["dirPath"] = a.get("payload", {}).get("folderPath") or ""
            assets.append(a)
        series_assets = self._build_series(episodes, root_id=root_id)
        assets.extend(series_assets)
        album_assets = self._build_albums(tracks, root_id=root_id)
        assets.extend(album_assets)

        summary = {
            "incremental": False,
            "photos": len(photos),
            "films": len(films),
            "series": len(series_assets),
            "episodes": len(episodes),
            "albums": len(album_assets),
            "tracks": len(tracks),
            "subtitleCues": sum(len(f["payload"].get("quotes", [])) for f in films),
            "filesSeen": seen,
            "errors": errors,
            "durationSeconds": round(time.time() - started, 2),
        }
        self._set(phase="writing catalog")
        self.db.replace_root_contents(root_id, assets, summary, dir_signatures=dir_sigs)
        return "full", summary

    def _root_has_legacy_null_dir_paths(self, root_id: str) -> bool:
        helper = getattr(self.db, "has_legacy_null_dir_paths", None)
        if callable(helper):
            return bool(helper(root_id))
        try:
            with self.db.lock:
                row = self.db.conn.execute(
                    "SELECT 1 FROM asset_payload WHERE root_id = ? AND (dir_path IS NULL OR dir_path = '') "
                    "AND kind IN ('photo', 'film') LIMIT 1;",
                    (root_id,),
                ).fetchone()
            return row is not None
        except Exception:
            return False

    def _deleted_dirs_affect_series_or_albums(self, root_id: str, deleted_dirs: List[str]) -> bool:
        helper = getattr(self.db, "deleted_dirs_affect_non_photo_film", None)
        if callable(helper):
            return bool(helper(root_id, deleted_dirs))
        del_norms = [os.path.normcase(os.path.abspath(dp)).rstrip("\\/") for dp in deleted_dirs]
        for kind in ("series", "album"):
            items, _ = self.db.get_payloads_readonly(kind)
            for item in items:
                if item.get("rootId") != root_id:
                    continue
                fp = item.get("folderPath")
                if not fp:
                    return True
                fp_norm = os.path.normcase(os.path.abspath(fp)).rstrip("\\/")
                for dn in del_norms:
                    if (
                        dn == fp_norm
                        or dn.startswith(fp_norm + os.sep)
                        or fp_norm.startswith(dn + os.sep)
                    ):
                        return True
        return False

    def scan_root(self, root_id: str, root_path: str) -> Tuple[List[Dict], Dict]:
        """Backward-compatible helper that commits a full scan and returns ([], summary)."""
        _, summary = self.scan_and_commit_root(root_id, root_path, force_full=True)
        return [], summary

    def _classify_directory(self, d, entries, photos, films, episodes, tracks, root_id: Optional[str] = None):
        by_ext: Dict[str, List[os.DirEntry]] = defaultdict(list)
        for e in entries:
            ext = os.path.splitext(e.name)[1].lower()
            by_ext[ext].append(e)

        image_entries = [e for ext in PHOTO_EXTENSIONS for e in by_ext.get(ext, [])]
        video_entries = [e for ext in VIDEO_EXTENSIONS for e in by_ext.get(ext, [])]
        audio_entries = [e for ext in AUDIO_EXTENSIONS for e in by_ext.get(ext, [])]
        subtitle_entries = [e for ext in SUBTITLE_EXTENSIONS for e in by_ext.get(ext, [])]
        nfo_entries = by_ext.get(".nfo", [])

        # Live Photo companions: small video whose stem matches a still image
        image_stems = {self.photo_engine.extract_stem(e.name).lower() for e in image_entries}
        live_videos, feature_videos = [], []
        for e in video_entries:
            stem = os.path.splitext(e.name)[0].lower()
            try:
                size = e.stat().st_size
            except OSError:
                size = 0
            if stem in image_stems and size <= LIVE_PHOTO_MAX_BYTES:
                live_videos.append(e)
            else:
                feature_videos.append(e)

        # Heuristic: folders with many photos (e.g. camera SD dump) shouldn't treat all photos as movie artwork
        non_poster_images = [e for e in image_entries if os.path.splitext(e.name)[0].lower() not in POSTER_NAMES]
        photo_dominant_dir = len(non_poster_images) >= 5 and not nfo_entries
        artwork_only = bool((feature_videos and not photo_dominant_dir) or audio_entries or nfo_entries)

        if non_poster_images and not artwork_only:
            photos.extend(self._build_photos(d, non_poster_images, live_videos, root_id=root_id))

        single_feature = len(feature_videos) == 1
        for e in feature_videos:
            item = self._parse_video(
                d, e, image_entries, subtitle_entries, nfo_entries,
                photo_dominant_dir=photo_dominant_dir,
                single_feature=single_feature,
                root_id=root_id,
            )
            if item is None:
                continue
            if item["kind"] == "film":
                films.append(item)
            else:
                episodes.append(item)

        if audio_entries:
            cover = self._find_artwork(d, image_entries, None)
            for e in audio_entries:
                t = self._parse_track(d, e, cover)
                if t:
                    tracks.append(t)

    # --- photos ----------------------------------------------------------

    @staticmethod
    def _camera_label(make: Optional[str], model: Optional[str]) -> Optional[str]:
        if not model:
            return make
        if not make or model.lower().startswith(make.split()[0].lower()):
            return model
        return f"{make.split()[0].title()} {model}"

    def _build_photos(self, d, image_entries, live_videos, root_id: Optional[str] = None) -> List[Dict]:
        def derivative(name):
            return os.path.splitext(name)[0] != self.photo_engine.extract_stem(name)
        ordered = sorted(image_entries, key=lambda e: (derivative(e.name), e.name.lower()))
        paths = [e.path for e in ordered] + [e.path for e in live_videos]
        sizes = {}
        for e in ordered + live_videos:
            try:
                sizes[e.path] = e.stat().st_size
            except OSError:
                sizes[e.path] = 0

        paired = self.photo_engine.pair_directory_files(paths)
        out = []
        folder = os.path.basename(d.rstrip("\\/")) or d
        for p in paired:
            primary = p["primaryPath"]
            meta = p["metadata"]
            asset_id = stable_id("photo", primary)
            primary_res = resource_id(primary)
            resources = [(primary_res, primary, "primaryOriginal", sizes.get(primary, 0))]
            raw_path = p.get("rawPath")
            if raw_path and raw_path != primary:
                resources.append((resource_id(raw_path), raw_path, "rawComponent", sizes.get(raw_path, 0)))
            if p.get("liveVideoPath"):
                lv = p["liveVideoPath"]
                resources.append((resource_id(lv), lv, "livePhotoVideo", sizes.get(lv, 0)))
            for alt in p["components"]["image"][1:]:
                resources.append((resource_id(alt), alt, "alternateEdition", sizes.get(alt, 0)))
            for alt in p["components"]["raw"][1:]:
                resources.append((resource_id(alt), alt, "rawComponent", sizes.get(alt, 0)))

            burst = stable_id("burst", d, p["burstGroupId"]) if p.get("burstGroupId") else None
            meta["isBurstLead"] = p.get("isBurstLead", False)
            meta["burstGroupId"] = burst
            taken = p["creationDate"]
            ext = os.path.splitext(primary)[1].lower()
            is_browser_img = ext in (".jpg", ".jpeg", ".png", ".webp")
            payload = {
                "assetId": asset_id,
                "rootId": root_id,
                "title": os.path.splitext(os.path.basename(primary))[0],
                "filename": os.path.basename(primary),
                "folder": folder,
                "folderPath": d,
                "camera": self._camera_label(meta.get("cameraMake"), meta.get("cameraModel")),
                "lens": meta.get("lensModel"),
                "iso": meta.get("iso"),
                "aperture": f"f/{meta['aperture']:.1f}" if meta.get("aperture") else None,
                "shutter": meta.get("shutterSpeed"),
                "focalLength": meta.get("focalLength"),
                "width": meta.get("width"),
                "height": meta.get("height"),
                "sizeBytes": sizes.get(primary, 0),
                "hasRaw": bool(raw_path),
                "rawFilename": os.path.basename(raw_path) if raw_path else None,
                "hasLiveVideo": bool(p.get("liveVideoPath")),
                "isBurstLead": bool(p.get("isBurstLead")),
                "burstGroupId": burst,
                "burstCount": p.get("burstCount", 1),
                "takenAt": taken,
                "lat": meta.get("latitude"),
                "lng": meta.get("longitude"),
                "resourceId": primary_res,
                "url": media_url(primary_res) if is_browser_img else thumb_url(primary_res, 1080),
                "thumbUrl": thumb_url(primary_res, 480),
                "componentCount": len(resources),
            }
            body = " ".join(str(x) for x in [
                payload["filename"], folder, payload["camera"], payload["lens"],
                _safe_date_str(taken),
            ] if x)
            out.append({
                "assetId": asset_id, "kind": "photo", "title": payload["title"], "sortKey": taken,
                "payload": payload, "resources": resources, "photoMeta": meta,
                "fts": [(payload["title"], body, "photo", {"thumbUrl": payload["thumbUrl"]})],
            })
        return out

    # --- video -----------------------------------------------------------

    def _find_artwork(self, d, image_entries, stem: Optional[str]) -> Optional[str]:
        by_name = {os.path.splitext(e.name)[0].lower(): e.path for e in image_entries
                   if os.path.splitext(e.name)[1].lower() in IMAGE_EXTENSIONS}
        if stem:
            s = stem.lower()
            for suffix in ("-poster", ".poster", "_poster", "-cover", "-thumb", "-fanart", ""):
                if s + suffix in by_name:
                    return by_name[s + suffix]
        for name in POSTER_NAMES:
            if name in by_name:
                return by_name[name]
        return None

    def _find_dir_artwork(self, d) -> Optional[str]:
        try:
            with os.scandir(d) as it:
                imgs = [e for e in it if e.is_file() and os.path.splitext(e.name)[1].lower() in IMAGE_EXTENSIONS]
        except OSError:
            return None
        return self._find_artwork(d, imgs, None)

    def _subtitles_for(self, stem: str, subtitle_entries, single_video: bool) -> List[str]:
        s = stem.lower()
        subs = [e.path for e in subtitle_entries if e.name.lower().startswith(s)]
        if not subs and single_video:
            subs = [e.path for e in subtitle_entries]
        def rank(p):
            n = os.path.basename(p).lower()
            lang = 0 if re.search(r"(chs|sc|zh|chi|简|cht|tc|繁)", n) else 1 if re.search(r"(eng|en\b)", n) else 2
            return (lang, 0 if n.endswith((".ass", ".ssa")) else 1, n)
        return sorted(subs, key=rank)

    def _video_duration(self, path: str) -> Optional[float]:
        if mutagen is None or os.path.splitext(path)[1].lower() not in (".mp4", ".m4v", ".mov"):
            return None
        try:
            f = mutagen.File(path)
            return float(f.info.length) if f and f.info else None
        except Exception:
            return None

    def _parse_video(
        self,
        d,
        entry,
        image_entries,
        subtitle_entries,
        nfo_entries,
        photo_dominant_dir: bool = False,
        single_feature: bool = False,
        root_id: Optional[str] = None,
    ) -> Optional[Dict]:
        path = entry.path
        stem, ext = os.path.splitext(entry.name)
        try:
            size = entry.stat().st_size
            mtime = entry.stat().st_mtime
        except OSError:
            size, mtime = 0, 0
        if size and size < 20 * 1024 * 1024 and re.search(r"(?i)\b(sample|trailer|teaser)\b", stem):
            return None

        res_id = resource_id(path)
        nfo_names = {e.name.lower(): e.path for e in nfo_entries}
        own_nfo = nfo_names.get(stem.lower() + ".nfo")
        subs = self._subtitles_for(stem, subtitle_entries, single_video=single_feature)

        is_clip = bool(photo_dominant_dir or is_camera_clip_filename(entry.name))
        ep = None if is_clip else self.parser.detect_episode(entry.name)
        meta = self.parser.parse_filename_metadata(entry.name)
        duration = self._video_duration(path)
        sub_label = "/".join(sorted({os.path.splitext(s)[1][1:].upper() for s in subs})) or "—"

        if ep:
            nfo = self.parser.parse_kodi_nfo(own_nfo) if own_nfo else {}
            title_after = ""
            m = re.search(r"(?i)(S\d{1,2}[ ._-]?E\d{1,4}|\d{1,2}x\d{2,3}|第\s*\d+\s*[话話集]|\bE[P]?\d{1,4}|\[\d{1,4}(?:v\d)?\]|\s-\s\d{1,4})(.*)$", stem)
            if m:
                title_after = re.sub(r"\[.*?\]|\(.*?\)", " ", m.group(2))
                title_after = re.sub(r"[._]", " ", title_after)
                title_after = re.sub(r"(?i)\b(2160p|1080p|720p|480p|x26[45]|h\.?26[45]|hevc|aac|flac|web-?dl|webrip|bluray|bdrip|10bit|8bit)\b.*$", "", title_after)
                title_after = title_after.strip(" -_.")
            folder = os.path.basename(d.rstrip("\\/"))
            series_dir = d
            season = ep["season"]
            if SEASON_DIR_RE.match(folder):
                series_dir = os.path.dirname(d.rstrip("\\/"))
                if season is None:
                    sm = re.search(r"\d+", folder)
                    season = int(sm.group(0)) if sm else None
            hint = ep["seriesHint"] or os.path.basename(series_dir.rstrip("\\/"))
            return {
                "kind": "episode",
                "seriesKey": re.sub(r"[^0-9a-z぀-ヿ一-鿿]+", "", hint.lower()) or series_dir.lower(),
                "seriesHint": hint,
                "seriesDir": series_dir,
                "season": season or 1,
                "episode": ep["episode"],
                "title": nfo.get("title") or title_after or f"Episode {ep['episode']}",
                "plot": nfo.get("plot"),
                "path": path, "resourceId": res_id, "size": size, "mtime": mtime,
                "duration": duration, "audio": meta.get("audio"), "quality": meta.get("quality"),
                "sub": sub_label, "subs": subs, "ext": ext.lower(),
                "poster": self._find_artwork(d, image_entries, stem),
            }

        nfo_path = own_nfo or nfo_names.get("movie.nfo")
        nfo = self.parser.parse_kodi_nfo(nfo_path) if nfo_path else {}
        title = nfo.get("title") or meta["title"]
        year = nfo.get("year") or meta.get("year")
        asset_id = stable_id("film", path)
        poster = None if photo_dominant_dir else self._find_artwork(d, image_entries, stem)

        resources = [(res_id, path, "primaryOriginal", size)]
        poster_res = None
        if poster:
            poster_res = resource_id(poster)
            resources.append((poster_res, poster, "poster", 0))

        cues: List[Dict] = []
        sub_meta = []
        for s in subs:
            sid = resource_id(s)
            resources.append((sid, s, "subtitle", 0))
            parsed = self.parser.parse_subtitles(s)
            sub_meta.append({"resourceId": sid, "filename": os.path.basename(s), "format": os.path.splitext(s)[1][1:].upper(), "cues": len(parsed)})
            if not cues and parsed:
                cues = parsed

        # If no local poster image exists, use ffmpeg keyframe thumbnail of the video itself
        poster_url = thumb_url(poster_res, 720) if poster_res else thumb_url(res_id, 480)
        scenes = []
        if cues:
            step = max(1, len(cues) // 5)
            for c in cues[step::step][:4]:
                scenes.append({"timestamp": c["timestampDisplay"], "timestampSeconds": c["timestampSeconds"],
                               "title": c["text"][:60], "mood": "Subtitle cue / 字幕"})
        quotes = self._pick_quotes(cues, title, year, poster_url, asset_id, res_id)
        folder = os.path.basename(d.rstrip("\\/")) or d

        payload = {
            "assetId": asset_id,
            "rootId": root_id,
            "title": title,
            "originalTitle": nfo.get("originalTitle"),
            "year": year,
            "edition": nfo.get("edition") or meta["edition"],
            "editionGroupKey": edition_group_key(title, year),
            "isCameraClip": is_clip,
            "quality": meta["quality"],
            "hdr": meta.get("hdr"),
            "audio": meta.get("audio"),
            "plot": nfo.get("plot") or nfo.get("tagline") or "",
            "rating": nfo.get("rating"),
            "director": nfo.get("director"),
            "directors": nfo.get("directors") or [],
            "actors": nfo.get("actors") or [],
            "genres": nfo.get("genres") or [],
            "studios": nfo.get("studios") or [],
            "poster": poster_url,
            "hasCustomPoster": bool(poster_res),
            "scenes": scenes,
            "quotes": quotes,
            "subtitles": sub_meta,
            "resourceId": res_id,
            "mediaUrl": media_url(res_id),
            "playable": ext.lower() in BROWSER_PLAYABLE_VIDEO,
            "container": ext[1:].upper(),
            "sizeBytes": size,
            "duration": fmt_duration(duration) if duration else None,
            "filename": entry.name,
            "folder": folder,
            "folderPath": d,
            "hasNfo": bool(nfo_path),
        }
        body = " ".join(filter(None, [payload["originalTitle"], payload["plot"], " ".join(payload["directors"]),
                                      " ".join(payload["actors"]), " ".join(payload["genres"]), entry.name, folder]))
        fts = [(title, body, "film", {"poster": poster_url, "year": year})]
        for c in cues:
            fts.append((title, c["text"], "quote", {"timestamp": c["timestampDisplay"], "timestampSeconds": c["timestampSeconds"],
                                                     "film": title, "year": year, "poster": poster_url}))
        return {
            "kind": "film", "assetId": asset_id, "title": title, "sortKey": mtime,
            "payload": payload, "resources": resources, "fts": fts,
        }

    def _pick_quotes(self, cues, film, year, poster, asset_id, res_id, n=8) -> List[Dict]:
        if not cues:
            return []
        candidates = [c for c in cues if 12 <= len(c["text"]) <= 220]
        longest = sorted(candidates, key=lambda c: len(c["text"]), reverse=True)[:n]
        longest.sort(key=lambda c: c["timestampSeconds"])
        out = []
        for c in longest:
            text = c["text"]
            out.append({
                "id": f"{asset_id}:{int(c['timestampSeconds'] * 1000)}",
                "film": film, "year": year,
                "timestamp": c["timestampDisplay"], "timestampSeconds": c["timestampSeconds"],
                "speaker": "",
                "textZh": text if has_cjk(text) else "",
                "textEn": "" if has_cjk(text) else text,
                "badge": "Subtitle Cue (字幕原文)",
                "poster": poster, "assetId": asset_id, "resourceId": res_id,
            })
        return out

    def _build_series(self, episodes: List[Dict], root_id: Optional[str] = None) -> List[Dict]:
        groups: Dict[str, List[Dict]] = defaultdict(list)
        for ep in episodes:
            groups[ep["seriesKey"]].append(ep)
        out = []
        for key, eps in groups.items():
            eps.sort(key=lambda e: (e["season"], e["episode"]))
            series_dir = max({e["seriesDir"] for e in eps}, key=len)
            nfo_path = os.path.join(series_dir, "tvshow.nfo")
            nfo = self.parser.parse_kodi_nfo(nfo_path) if os.path.exists(nfo_path) else {}
            title = nfo.get("title") or eps[0]["seriesHint"]
            asset_id = stable_id("series", series_dir, key)
            poster = self._find_dir_artwork(series_dir) or next((e["poster"] for e in eps if e["poster"]), None)
            resources = []
            poster_res = None
            if poster:
                poster_res = resource_id(poster)
                resources.append((poster_res, poster, "poster", 0))
            ep_payload = []
            fts = []
            for e in eps:
                resources.append((e["resourceId"], e["path"], "episode", e["size"]))
                for s in e["subs"]:
                    resources.append((resource_id(s), s, "subtitle", 0))
                ep_payload.append({
                    "episodeNumber": e["episode"], "season": e["season"], "title": e["title"],
                    "duration": fmt_duration(e["duration"]) if e["duration"] else "—",
                    "audio": e["audio"] or e["ext"][1:].upper(), "sub": e["sub"],
                    "resourceId": e["resourceId"], "mediaUrl": media_url(e["resourceId"]),
                    "playable": e["ext"] in BROWSER_PLAYABLE_VIDEO, "quality": e["quality"],
                    "filename": os.path.basename(e["path"]),
                    "sizeBytes": e["size"],
                    "subtitles": [{"resourceId": resource_id(s), "filename": os.path.basename(s),
                                   "format": os.path.splitext(s)[1][1:].upper()} for s in e["subs"]],
                })
            seasons = sorted({e["season"] for e in eps})
            genres = nfo.get("genres") or []
            creator = ", ".join((nfo.get("studios") or []) + (nfo.get("credits") or [])) or None
            poster_url = thumb_url(poster_res, 720) if poster_res else (thumb_url(eps[0]["resourceId"], 480) if eps else None)
            payload = {
                "id": asset_id, "assetId": asset_id,
                "rootId": root_id,
                "title": title,
                "originalTitle": nfo.get("originalTitle") or title,
                "creator": creator or "—",
                "studios": nfo.get("studios") or [],
                "seasonsCount": len(seasons),
                "seasons": seasons,
                "episodesCount": len(eps),
                "status": f"{len(eps)} episodes on disk (本地 {len(eps)} 集)",
                "genre": " / ".join(genres) or "—",
                "plot": nfo.get("plot"),
                "poster": poster_url,
                "episodes": ep_payload,
                "folderPath": series_dir,
            }
            body = " ".join(filter(None, [nfo.get("plot"), " ".join(genres), creator] + [e["title"] for e in eps]))
            fts.append((title, body, "series", {"poster": payload["poster"]}))
            out.append({
                "assetId": asset_id, "kind": "series", "title": title,
                "sortKey": max(e["mtime"] for e in eps), "payload": payload,
                "resources": resources, "fts": fts,
            })
        return out

    # --- music -----------------------------------------------------------

    def _parse_track(self, d, entry, folder_cover: Optional[str]) -> Optional[Dict]:
        path = entry.path
        ext = os.path.splitext(entry.name)[1].lower()
        try:
            st = entry.stat()
            size, mtime = st.st_size, st.st_mtime
        except OSError:
            size, mtime = 0, 0
        tags, info = {}, None
        if mutagen is not None:
            try:
                f = mutagen.File(path, easy=True)
                if f is not None:
                    info = f.info
                    if f.tags:
                        tags = {k.lower(): v for k, v in dict(f.tags).items()}
                        for frame, name in ID3_FRAME_NAMES.items():
                            if frame in tags and name not in tags:
                                tags[name] = str(tags[frame])
            except Exception:
                pass

        def tag(name):
            v = tags.get(name)
            if isinstance(v, list):
                v = v[0] if v else None
            return str(v).strip() if v else None

        def num(value):
            m = re.match(r"\s*(\d+)", value or "")
            return int(m.group(1)) if m else None

        stem = os.path.splitext(entry.name)[0]
        track_no = num(tag("tracknumber")) or num(re.match(r"\s*(\d{1,3})", stem).group(1) if re.match(r"\s*(\d{1,3})", stem) else None)
        title = tag("title") or re.sub(r"^\s*\d{1,3}[\s._-]+", "", stem)
        sample_rate = getattr(info, "sample_rate", None) if info else None
        bits = getattr(info, "bits_per_sample", None) if info else None
        length = getattr(info, "length", None) if info else None
        year = num(tag("date") or tag("year") or "")
        return {
            "path": path, "dir": d, "resourceId": resource_id(path), "size": size, "mtime": mtime, "ext": ext,
            "trackNo": track_no, "disc": num(tag("discnumber")) or 1,
            "title": title, "artist": tag("artist"), "albumArtist": tag("albumartist"),
            "album": tag("album"), "genre": tag("genre"), "year": year,
            "sampleRate": sample_rate, "bitDepth": bits, "length": length,
            "bitrate": getattr(info, "bitrate", None) if info else None,
            "folderCover": folder_cover,
        }

    @staticmethod
    def _format_label(ext: str, sample_rate, bits, bitrate) -> str:
        codec = {".m4a": "AAC/ALAC", ".dsf": "DSD", ".dff": "DSD", ".aif": "AIFF", ".wv": "WavPack"}.get(ext, ext[1:].upper())
        if ext in (".dsf", ".dff") and sample_rate:
            mult = round(sample_rate / 44100)
            return f"DSD{mult} {sample_rate / 1e6:.1f}MHz"
        if sample_rate and bits:
            return f"{codec} {sample_rate / 1000:g}kHz / {bits}-bit"
        if sample_rate and bitrate:
            return f"{codec} {sample_rate / 1000:g}kHz / {round(bitrate / 1000)} kbps"
        return codec

    def _build_albums(self, tracks: List[Dict], root_id: Optional[str] = None) -> List[Dict]:
        groups: Dict[Tuple, List[Dict]] = defaultdict(list)
        for t in tracks:
            if t["album"]:
                key = ((t["albumArtist"] or "").lower(), t["album"].lower())
            else:
                key = ("", "dir:" + os.path.normcase(t["dir"]))
            groups[key].append(t)
        out = []
        for key, ts in groups.items():
            ts.sort(key=lambda t: (t["disc"] or 1, t["trackNo"] or 999, t["title"].lower()))
            first = ts[0]
            album_title = first["album"] or os.path.basename(first["dir"].rstrip("\\/"))
            artists = []
            for t in ts:
                a = t["albumArtist"] or t["artist"]
                if a and a not in artists:
                    artists.append(a)
            artist = first["albumArtist"] or (" / ".join(artists[:3]) if artists else "Unknown Artist")
            asset_id = stable_id("album", *sorted({t["dir"] for t in ts}), key[1])
            resources = []
            cover_res = None
            cover_path = first["folderCover"]
            if cover_path:
                cover_res = resource_id(cover_path)
                resources.append((cover_res, cover_path, "cover", 0))
            elif extract_audio_cover(first["path"]) is not None:
                cover_res = first["resourceId"]
            track_payload = []
            for i, t in enumerate(ts):
                resources.append((t["resourceId"], t["path"], "track", t["size"]))
                track_payload.append({
                    "trackNo": t["trackNo"] or i + 1, "disc": t["disc"], "title": t["title"],
                    "artist": t["artist"] or artist,
                    "duration": fmt_duration(t["length"]), "durationSeconds": t["length"],
                    "sampleRate": f"{t['sampleRate'] / 1000:.1f} kHz" if t["sampleRate"] else "—",
                    "bitDepth": f"{t['bitDepth']}-bit" if t["bitDepth"] else (f"{round(t['bitrate'] / 1000)} kbps" if t["bitrate"] else "—"),
                    "format": t["ext"][1:].upper(),
                    "resourceId": t["resourceId"], "mediaUrl": media_url(t["resourceId"]),
                    "playable": t["ext"] in BROWSER_PLAYABLE_AUDIO,
                })
            best = max(ts, key=lambda t: ((t["sampleRate"] or 0), (t["bitDepth"] or 0)))
            years = [t["year"] for t in ts if t["year"]]
            genres = []
            for t in ts:
                if t["genre"] and t["genre"] not in genres:
                    genres.append(t["genre"])
            payload = {
                "id": asset_id, "assetId": asset_id,
                "rootId": root_id,
                "title": album_title, "artist": artist,
                "year": min(years) if years else None,
                "genre": " / ".join(genres[:3]) or "—",
                "format": self._format_label(best["ext"], best["sampleRate"], best["bitDepth"], best["bitrate"]),
                "cover": thumb_url(cover_res, 720) if cover_res else None,
                "tracks": track_payload,
                "totalDuration": fmt_duration(sum(t["length"] or 0 for t in ts)),
                "folderPath": first["dir"],
            }
            body = " ".join([artist] + [t["title"] for t in ts] + [t["artist"] or "" for t in ts] + genres)
            out.append({
                "assetId": asset_id, "kind": "album", "title": album_title,
                "sortKey": max(t["mtime"] for t in ts), "payload": payload,
                "resources": resources, "fts": [(album_title, body, "album", {"cover": payload["cover"], "artist": artist})],
            })
        return out
