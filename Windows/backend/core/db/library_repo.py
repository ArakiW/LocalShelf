#!/usr/bin/env python3
"""
Windows/backend/core/db/library_repo.py

Library roots, asset/resource/photo metadata CRUD, incremental & full scan commits,
zero-copy payload hot cache, bilingual CJK + Latin FTS5 search, and embedded MKV quote indexing.
"""

import json
import os
import re
import time
import unicodedata
from typing import Any, Dict, List, Optional, Tuple

_CJK_RUN_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+")
_LATIN_WORD_RE = re.compile(r"[A-Za-z0-9_]+")


def _is_cjk_char(ch: str) -> bool:
    return (
        "\u4e00" <= ch <= "\u9fff"
        or "\u3400" <= ch <= "\u4dbf"
        or "\u3040" <= ch <= "\u30ff"
        or "\uac00" <= ch <= "\ud7af"
    )


def _has_cjk(text: str) -> bool:
    return any(_is_cjk_char(c) for c in text)


class LibraryRepoMixin:
    """Repository methods for roots, scanned assets/resources, payloads, and CJK FTS5 search."""

    # ------------------------------------------------------------------
    # Bilingual CJK + Latin FTS5 Search (ADR-002)
    # ------------------------------------------------------------------

    @staticmethod
    def tokenize_cjk_and_latin(text: str) -> str:
        if not text:
            return ""
        tokens: List[str] = []
        normalized = unicodedata.normalize("NFKC", text)
        latin_words = _LATIN_WORD_RE.findall(normalized)
        tokens.extend(w.lower() for w in latin_words)
        cjk_chars = [c for c in normalized if _is_cjk_char(c)]
        tokens.extend(cjk_chars)
        for i in range(len(cjk_chars) - 1):
            tokens.append(f"{cjk_chars[i]}{cjk_chars[i + 1]}")
        return " ".join(tokens)

    @classmethod
    def _build_query_terms(cls, query: str) -> Tuple[List[str], List[str]]:
        """
        Builds strict (precision) and relaxed (fallback) FTS5 term lists.
        Strict keeps Latin words + CJK bigrams per contiguous run (or unigram for 1-char runs)
        so multi-character CJK phrases require matching bigrams rather than matching any single char.
        """
        if not query:
            return [], []
        normalized = unicodedata.normalize("NFKC", query)
        strict_terms: List[str] = []
        relaxed_terms: List[str] = []

        for w in _LATIN_WORD_RE.findall(normalized):
            wl = w.lower()
            if wl not in strict_terms:
                strict_terms.append(wl)
            if wl not in relaxed_terms:
                relaxed_terms.append(wl)

        for run in _CJK_RUN_RE.findall(normalized):
            if len(run) == 1:
                if run not in strict_terms:
                    strict_terms.append(run)
                if run not in relaxed_terms:
                    relaxed_terms.append(run)
            else:
                for i in range(len(run) - 1):
                    bg = run[i : i + 2]
                    if bg not in strict_terms:
                        strict_terms.append(bg)
                    if bg not in relaxed_terms:
                        relaxed_terms.append(bg)
                for ch in run:
                    if ch not in relaxed_terms:
                        relaxed_terms.append(ch)

        return strict_terms, relaxed_terms

    def _match_expression(self, query: str) -> Optional[str]:
        strict_terms, _ = self._build_query_terms(query)
        if not strict_terms:
            return None
        return " AND ".join(f'"{t}"*' for t in strict_terms)

    def _match_expression_fallback(self, query: str) -> Optional[str]:
        _, relaxed_terms = self._build_query_terms(query)
        if not relaxed_terms:
            return None
        return " OR ".join(f'"{t}"*' for t in relaxed_terms)

    def _run_fts_query(self, match_expr: str, limit: int, kinds: Optional[List[str]]) -> List[Any]:
        sql = """
            SELECT asset_id, title, body, kind, ref, rank
            FROM fts_library
            WHERE fts_library MATCH ?
        """
        params: List[Any] = [match_expr]
        if kinds:
            sql += f" AND kind IN ({','.join('?' for _ in kinds)})"
            params.extend(kinds)
        sql += " ORDER BY rank LIMIT ?;"
        params.append(limit)
        with self.lock:
            return self.conn.execute(sql, params).fetchall()

    def search_fts(self, query: str, limit: int = 50, kinds: Optional[List[str]] = None) -> List[Dict]:
        match_expr = self._match_expression(query)
        if not match_expr:
            return []
        rows = self._run_fts_query(match_expr, limit, kinds)
        if not rows:
            fallback_expr = self._match_expression_fallback(query)
            if fallback_expr and fallback_expr != match_expr:
                rows = self._run_fts_query(fallback_expr, limit, kinds)
        results = []
        for row in rows:
            ref = json.loads(row["ref"]) if row["ref"] else {}
            results.append({
                "assetId": row["asset_id"],
                "title": row["title"],
                "snippet": row["body"][:240] if row["body"] else "",
                "kind": row["kind"],
                "rank": row["rank"],
                **ref,
            })
        return results

    # ------------------------------------------------------------------
    # Assets, Resources, Photo Metadata
    # ------------------------------------------------------------------

    def insert_asset(
        self,
        asset_id: str,
        kind: str,
        display_title: str,
        creation_date: float,
        primary_root_id: Optional[str] = None,
    ) -> None:
        with self.lock, self.conn:
            self.conn.execute(
                "INSERT OR REPLACE INTO asset_record (id, kind, display_title, creation_date, primary_root_id) VALUES (?, ?, ?, ?, ?);",
                (asset_id, kind, display_title, creation_date, primary_root_id),
            )

    def insert_resource(
        self,
        res_id: str,
        asset_id: str,
        file_path: str,
        role: str,
        byte_size: int = 0,
        file_hash: str = "",
    ) -> None:
        with self.lock, self.conn:
            self.conn.execute(
                "INSERT OR REPLACE INTO resource_record (id, asset_id, file_path, role, byte_size, file_hash) VALUES (?, ?, ?, ?, ?, ?);",
                (res_id, asset_id, file_path, role, byte_size, file_hash),
            )

    def insert_photo_metadata(
        self,
        meta_id: str,
        asset_id: str,
        width: int,
        height: int,
        iso: int,
        aperture: float,
        shutter: str,
        focal: float,
        camera: str,
        lens: str,
        has_raw: bool,
        is_burst_lead: bool = False,
        burst_group_id: Optional[str] = None,
    ) -> None:
        with self.lock, self.conn:
            self.conn.execute("""
                INSERT OR REPLACE INTO photo_metadata
                (id, asset_id, width, height, iso, aperture, shutter_speed, focal_length, camera_model, lens_model, has_raw_component, is_burst_lead, burst_group_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
            """, (
                meta_id, asset_id, width, height, iso, aperture, shutter, focal, camera, lens,
                int(has_raw), int(is_burst_lead), burst_group_id,
            ))

    # ------------------------------------------------------------------
    # Library Roots & Scanned Payloads
    # ------------------------------------------------------------------

    def list_roots(self) -> List[Dict]:
        with self.lock:
            rows = self.conn.execute("SELECT * FROM library_root ORDER BY added_date;").fetchall()
            counts = {
                (r["root_id"], r["kind"]): r["n"]
                for r in self.conn.execute("SELECT root_id, kind, COUNT(*) AS n FROM asset_payload GROUP BY root_id, kind;")
            }
        roots = []
        for row in rows:
            roots.append({
                "id": row["id"],
                "path": row["path"],
                "addedDate": row["added_date"],
                "lastScanDate": row["last_scan_date"],
                "lastScanSummary": json.loads(row["last_scan_summary"]) if row["last_scan_summary"] else None,
                "counts": {k: counts.get((row["id"], k), 0) for k in ("photo", "film", "series", "album")},
            })
        return roots

    def get_root(self, root_id: str) -> Optional[Dict]:
        with self.lock:
            row = self.conn.execute("SELECT * FROM library_root WHERE id = ?;", (root_id,)).fetchone()
        return dict(row) if row else None

    def add_root(self, root_id: str, path: str) -> Dict:
        with self.lock, self.conn:
            existing = self.conn.execute("SELECT * FROM library_root WHERE path = ?;", (path,)).fetchone()
            if existing:
                return dict(existing)
            now = time.time()
            self.conn.execute(
                "INSERT INTO library_root (id, path, added_date) VALUES (?, ?, ?);",
                (root_id, path, now),
            )
            self.conn.execute(
                "INSERT OR REPLACE INTO volume_root (id, mount_path, display_label, last_seen_date) VALUES (?, ?, ?, ?);",
                (root_id, path, os.path.basename(path.rstrip("\\/")) or path, now),
            )
        # Invalidate roots & payload-derived facets caches immediately
        self._bump("roots", "payload")
        return {"id": root_id, "path": path}

    def remove_root(self, root_id: str) -> None:
        with self.lock, self.conn:
            self._clear_root_caches_locked(root_id)
            self._clear_root_locked(root_id)
            self.conn.execute("DELETE FROM dir_scan_cache WHERE root_id = ?;", (root_id,))
            self.conn.execute("DELETE FROM library_root WHERE id = ?;", (root_id,))
            self.conn.execute("DELETE FROM volume_root WHERE id = ?;", (root_id,))
            self._bump("roots", "payload")

    def _clear_root_caches_locked(self, root_id: str) -> None:
        self.conn.execute(
            "DELETE FROM photo_dhash WHERE asset_id IN (SELECT id FROM asset_record WHERE primary_root_id = ?);",
            (root_id,),
        )
        self.conn.execute(
            """
            DELETE FROM media_probe_cache
            WHERE resource_id IN (
                SELECT r.id FROM resource_record r
                JOIN asset_record a ON a.id = r.asset_id
                WHERE a.primary_root_id = ?
            );
            """,
            (root_id,),
        )

    def _clear_root_locked(self, root_id: str) -> None:
        self.conn.execute("DELETE FROM fts_library WHERE root_id = ?;", (root_id,))
        self.conn.execute("DELETE FROM asset_payload WHERE root_id = ?;", (root_id,))
        self.conn.execute(
            "DELETE FROM resource_record WHERE asset_id IN (SELECT id FROM asset_record WHERE primary_root_id = ?);",
            (root_id,),
        )
        self.conn.execute(
            "DELETE FROM photo_metadata WHERE asset_id IN (SELECT id FROM asset_record WHERE primary_root_id = ?);",
            (root_id,),
        )
        self.conn.execute("DELETE FROM asset_record WHERE primary_root_id = ?;", (root_id,))

    def _insert_asset_bundle_locked(self, root_id: str, a: Dict) -> None:
        self.conn.execute(
            "INSERT OR REPLACE INTO asset_record (id, kind, display_title, creation_date, primary_root_id) VALUES (?, ?, ?, ?, ?);",
            (a["assetId"], a["kind"], a["title"], a.get("sortKey") or 0.0, root_id),
        )
        for res_id, path, role, size in a.get("resources", []):
            self.conn.execute(
                "INSERT OR REPLACE INTO resource_record (id, asset_id, file_path, role, byte_size, file_hash) VALUES (?, ?, ?, ?, ?, '');",
                (res_id, a["assetId"], path, role, size),
            )
        meta = a.get("photoMeta")
        if meta:
            self.conn.execute("""
                INSERT OR REPLACE INTO photo_metadata
                (id, asset_id, width, height, iso, aperture, shutter_speed, focal_length, camera_model, lens_model,
                 has_raw_component, is_burst_lead, burst_group_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
            """, (
                a["assetId"] + ":meta", a["assetId"], meta.get("width"), meta.get("height"), meta.get("iso"),
                meta.get("aperture"), meta.get("shutterSpeed"), meta.get("focalLength"), meta.get("cameraModel"),
                meta.get("lensModel"), int(bool(meta.get("hasRawComponent"))), int(bool(meta.get("isBurstLead"))),
                meta.get("burstGroupId"),
            ))
        dir_path = a.get("dirPath") or a.get("payload", {}).get("folderPath") or ""
        self.conn.execute(
            "INSERT OR REPLACE INTO asset_payload (asset_id, root_id, kind, sort_key, payload, dir_path) VALUES (?, ?, ?, ?, ?, ?);",
            (a["assetId"], root_id, a["kind"], a.get("sortKey") or 0.0, json.dumps(a["payload"], ensure_ascii=False), dir_path),
        )
        for title, body, kind, ref in a.get("fts", []):
            self.conn.execute(
                "INSERT INTO fts_library (title, body, kind, asset_id, root_id, ref, tokens) VALUES (?, ?, ?, ?, ?, ?, ?);",
                (
                    title, body, kind, a["assetId"], root_id,
                    json.dumps(ref, ensure_ascii=False) if ref else "",
                    self.tokenize_cjk_and_latin(f"{title} {body}"),
                ),
            )

    def get_dir_scan_cache(self, root_id: str) -> Dict[str, Tuple[float, int]]:
        with self.lock:
            rows = self.conn.execute(
                "SELECT dir_path, dir_mtime, entry_count FROM dir_scan_cache WHERE root_id = ?;",
                (root_id,),
            ).fetchall()
        return {r["dir_path"]: (float(r["dir_mtime"]), int(r["entry_count"])) for r in rows}

    def root_needs_full_rescan(self, root_id: str, deleted_dirs: Optional[List[str]] = None) -> bool:
        """
        Returns True if an incremental rescan cannot safely update `root_id`:
          1) Legacy pre-migration rows exist with `dir_path IS NULL` or empty, OR
          2) Any `deleted_dirs` contained resources belonging to multi-dir `series` or `album` assets.
        """
        with self.lock:
            legacy = self.conn.execute(
                "SELECT 1 FROM asset_payload WHERE root_id = ? AND kind IN ('photo', 'film') AND (dir_path IS NULL OR dir_path = '') LIMIT 1;",
                (root_id,),
            ).fetchone()
            if legacy is not None:
                return True
            if not deleted_dirs:
                return False
            deleted_norm = {os.path.normcase(os.path.abspath(d)).rstrip("\\/") for d in deleted_dirs if d}
            if not deleted_norm:
                return False

            # Check series/album dir_path directly
            sa_rows = self.conn.execute(
                "SELECT dir_path FROM asset_payload WHERE root_id = ? AND kind IN ('series', 'album');",
                (root_id,),
            ).fetchall()
            for r in sa_rows:
                dp = r["dir_path"]
                if dp and os.path.normcase(os.path.abspath(dp)).rstrip("\\/") in deleted_norm:
                    return True

            # Also check episode/track file parent dirs (covers deleted Season or Disc subfolders)
            res_rows = self.conn.execute(
                """
                SELECT r.file_path FROM resource_record r
                JOIN asset_record a ON a.id = r.asset_id
                WHERE a.primary_root_id = ? AND a.kind IN ('series', 'album');
                """,
                (root_id,),
            ).fetchall()
            for r in res_rows:
                parent = os.path.normcase(os.path.dirname(os.path.abspath(r["file_path"]))).rstrip("\\/")
                if parent in deleted_norm:
                    return True
        return False

    def replace_root_contents(
        self,
        root_id: str,
        assets: List[Dict],
        summary: Dict,
        dir_signatures: Optional[Dict[str, Tuple[float, int]]] = None,
    ) -> None:
        now = time.time()
        with self.lock, self.conn:
            self._clear_root_locked(root_id)
            self.conn.execute("DELETE FROM dir_scan_cache WHERE root_id = ?;", (root_id,))
            for a in assets:
                self._insert_asset_bundle_locked(root_id, a)
            if dir_signatures:
                for dp, (mt, cnt) in dir_signatures.items():
                    self.conn.execute(
                        "INSERT OR REPLACE INTO dir_scan_cache (root_id, dir_path, dir_mtime, entry_count, scanned_at) VALUES (?, ?, ?, ?, ?);",
                        (root_id, dp, mt, cnt, now),
                    )
            self.conn.execute(
                "UPDATE library_root SET last_scan_date = ?, last_scan_summary = ? WHERE id = ?;",
                (now, json.dumps(summary, ensure_ascii=False), root_id),
            )
            self._bump("payload")

    def apply_incremental_root_updates(
        self,
        root_id: str,
        dirty_dirs: List[str],
        deleted_dirs: List[str],
        new_assets: List[Dict],
        dir_signatures: Dict[str, Tuple[float, int]],
        summary: Dict,
    ) -> None:
        """
        Incremental directory-level update: only replaces photo/film assets whose parent directory
        changed or was deleted, leaving untouched directories intact for 10x faster 70k+ rescans.
        """
        now = time.time()
        deleted_set = set(deleted_dirs)
        dirs_to_purge = list(set(dirty_dirs) | deleted_set)
        with self.lock, self.conn:
            for dp in dirs_to_purge:
                old_ids = [
                    r["asset_id"]
                    for r in self.conn.execute(
                        "SELECT asset_id FROM asset_payload WHERE root_id = ? AND dir_path = ? AND kind IN ('photo', 'film');",
                        (root_id, dp),
                    ).fetchall()
                ]
                for aid in old_ids:
                    if dp in deleted_set:
                        self.conn.execute("DELETE FROM photo_dhash WHERE asset_id = ?;", (aid,))
                        self.conn.execute(
                            "DELETE FROM media_probe_cache WHERE resource_id IN (SELECT id FROM resource_record WHERE asset_id = ?);",
                            (aid,),
                        )
                    self.conn.execute("DELETE FROM fts_library WHERE asset_id = ? AND root_id = ?;", (aid, root_id))
                    self.conn.execute("DELETE FROM resource_record WHERE asset_id = ?;", (aid,))
                    self.conn.execute("DELETE FROM photo_metadata WHERE asset_id = ?;", (aid,))
                    self.conn.execute("DELETE FROM asset_payload WHERE asset_id = ?;", (aid,))
                    self.conn.execute("DELETE FROM asset_record WHERE id = ?;", (aid,))
                if dp in deleted_set:
                    self.conn.execute("DELETE FROM dir_scan_cache WHERE root_id = ? AND dir_path = ?;", (root_id, dp))

            for a in new_assets:
                self._insert_asset_bundle_locked(root_id, a)

            for dp in dirty_dirs:
                sig = dir_signatures.get(dp)
                if sig:
                    self.conn.execute(
                        "INSERT OR REPLACE INTO dir_scan_cache (root_id, dir_path, dir_mtime, entry_count, scanned_at) VALUES (?, ?, ?, ?, ?);",
                        (root_id, dp, sig[0], sig[1], now),
                    )
            self.conn.execute(
                "UPDATE library_root SET last_scan_date = ?, last_scan_summary = ? WHERE id = ?;",
                (now, json.dumps(summary, ensure_ascii=False), root_id),
            )
            self._bump("payload")

    def get_payloads_readonly(self, kind: str) -> Tuple[List[Dict], int]:
        """Zero-copy read-only access to cached payloads. Callers MUST NOT mutate returned dicts!"""
        with self.lock:
            cached = self._payload_cache.get(kind)
            if cached is None:
                rows = self.conn.execute(
                    "SELECT root_id, payload FROM asset_payload WHERE kind = ? ORDER BY sort_key DESC;",
                    (kind,),
                ).fetchall()
                items = []
                for r in rows:
                    p = json.loads(r["payload"])
                    if "rootId" not in p:
                        p["rootId"] = r["root_id"]
                    items.append(p)
                cached = (items, len(items))
                self._payload_cache[kind] = cached
            return cached

    def get_payloads(self, kind: str, limit: Optional[int] = None) -> Tuple[List[Dict], int]:
        all_items, total = self.get_payloads_readonly(kind)
        subset = all_items[:limit] if limit else all_items
        # Return shallow copies so callers can enrich per-request without mutating the cache
        return [dict(p) for p in subset], total

    def get_payload(self, asset_id: str) -> Optional[Dict]:
        res = self.get_payload_with_kind(asset_id)
        return res[1] if res else None

    def get_payload_with_kind(self, asset_id: str) -> Optional[Tuple[str, Dict]]:
        """Returns (kind, payload_dict) from asset_payload, or None if not found."""
        with self.lock:
            row = self.conn.execute(
                "SELECT root_id, kind, payload FROM asset_payload WHERE asset_id = ?;",
                (asset_id,),
            ).fetchone()
        if not row:
            return None
        p = json.loads(row["payload"])
        if "rootId" not in p:
            p["rootId"] = row["root_id"]
        return row["kind"], p

    def get_resource(self, resource_id: str) -> Optional[Dict]:
        with self.lock:
            row = self.conn.execute("SELECT * FROM resource_record WHERE id = ?;", (resource_id,)).fetchone()
        return dict(row) if row else None

    def get_resources_for_asset(self, asset_id: str) -> List[Dict]:
        with self.lock:
            rows = self.conn.execute("SELECT * FROM resource_record WHERE asset_id = ?;", (asset_id,)).fetchall()
        return [dict(r) for r in rows]

    def asset_exists(self, asset_id: str) -> bool:
        with self.lock:
            return self.conn.execute("SELECT 1 FROM asset_record WHERE id = ?;", (asset_id,)).fetchone() is not None

    # ------------------------------------------------------------------
    # Embedded MKV/MP4 Soft-Subtitle Quote Indexing (ADR-001 Compliant)
    # ------------------------------------------------------------------

    def index_embedded_film_quotes(self, asset_id: str, film_title: str, cues: List[Dict]) -> Dict:
        """
        Indexes dialogue cues extracted from an embedded MKV/MP4 subtitle track into FTS5
        and attaches representative scenes/quotes to the film's cached catalog payload.
        Emits the unified subtitle schema (timestampSeconds, textZh/textEn, badge, year, poster)
        with backward-compatible `seconds` / `text` aliases.
        """
        if not cues:
            return {"cuesIndexed": 0, "scenes": []}
        with self.lock:
            row = self.conn.execute(
                "SELECT root_id, kind, sort_key, payload FROM asset_payload WHERE asset_id = ?;",
                (asset_id,),
            ).fetchone()
            if not row:
                return {"cuesIndexed": 0, "scenes": []}
            payload = json.loads(row["payload"])

        year = payload.get("year")
        poster = payload.get("poster")

        # Pick up to 24 evenly spaced representative lines for the film's scenes/quotes view
        step = max(1, len(cues) // 24)
        sampled = cues[::step][:24]
        scenes = [
            {
                "timestamp": c["timestamp"],
                "timestampSeconds": c["seconds"],
                "seconds": c["seconds"],
                "title": c["text"][:140],
                "mood": "Embedded Sub / 内封字幕",
            }
            for c in sampled
        ]
        quotes = []
        for i, c in enumerate(sampled[:16]):
            txt = c["text"]
            cjk = _has_cjk(txt)
            quotes.append({
                "id": f"{asset_id}_emb_{i}",
                "film": film_title,
                "year": year,
                "assetId": asset_id,
                "resourceId": payload.get("resourceId"),
                "playable": payload.get("playable"),
                "poster": poster,
                "timestamp": c["timestamp"],
                "timestampSeconds": c["seconds"],
                "seconds": c["seconds"],
                "text": txt,
                "textZh": txt if cjk else "",
                "textEn": "" if cjk else txt,
                "badge": "Embedded Subtitle (内封字幕)",
                "speaker": "Embedded Subtitle",
            })
        payload["scenes"] = scenes
        payload["quotes"] = quotes

        # Batch insert up to 1,500 dialogue lines into fts_library for instant Ctrl+K & Quote Studio search
        root_id = row["root_id"]
        fts_cues = cues[:1500]
        fts_rows = []
        for c in fts_cues:
            title_col = f"{film_title} • {c['timestamp']}"
            txt_col = c["text"]
            ref_json = json.dumps(
                {
                    "timestamp": c["timestamp"],
                    "timestampSeconds": c["seconds"],
                    "seconds": c["seconds"],
                    "film": film_title,
                    "year": year,
                    "poster": poster,
                },
                ensure_ascii=False,
            )
            tok = self.tokenize_cjk_and_latin(f"{film_title} {txt_col}")
            fts_rows.append((title_col, txt_col, "quote", asset_id, root_id, ref_json, tok))

        with self.lock, self.conn:
            self.conn.execute(
                "UPDATE asset_payload SET payload = ? WHERE asset_id = ?;",
                (json.dumps(payload, ensure_ascii=False), asset_id),
            )
            self.conn.execute("DELETE FROM fts_library WHERE asset_id = ? AND kind = 'quote';", (asset_id,))
            self.conn.executemany(
                "INSERT INTO fts_library (title, body, kind, asset_id, root_id, ref, tokens) VALUES (?, ?, ?, ?, ?, ?, ?);",
                fts_rows,
            )
            self._invalidate_payload_cache()
        return {"cuesIndexed": len(fts_rows), "scenes": scenes, "quotesCount": len(quotes)}
