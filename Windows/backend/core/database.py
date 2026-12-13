#!/usr/bin/env python3
"""
Windows/backend/core/database.py

SQLite Catalog Database implementation for LocalShelf Windows.
Maintains 100% schema compatibility with macOS localshelf_catalog.sqlite and existing
Windows catalogs (including film_rating), WAL mode, atomic transactions, and ADR-002 CJK FTS5.

Tables added cleanly on top of the shared schema:
  * library_root           - user-added folders scanned read-only (ADR-001)
  * asset_payload          - denormalized JSON per asset for fast studio views & pagination
  * fts_library            - FTS5 index over assets and subtitle cues, partitioned by root
  * asset_curation         - universal ratings (1-5), favorites, custom tags, notes, watched status
  * collection / _item     - user-defined collections / albums / playlists
  * bird_observation_extra - rich AI diagnostics, crop ROI, and birder field notes
  * media_probe_cache      - cached ffprobe stream metadata
  * network_node           - persisted Immich / SMB / WebDAV / fnOS server nodes
  * transcode_job          - persisted FFmpeg transcoding job history
"""

import os
import re
import json
import time
import shutil
import zipfile
import hashlib
import sqlite3
import threading
import unicodedata
from collections import Counter, defaultdict
from typing import List, Dict, Optional, Tuple, Any

import numpy as np


class CatalogDatabase:
    def __init__(self, db_path: str):
        self.db_path = db_path
        os.makedirs(os.path.dirname(os.path.abspath(db_path)), exist_ok=True)
        self.conn = sqlite3.connect(self.db_path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.lock = threading.RLock()
        self._payload_cache: Dict[str, Tuple[List[Dict], int]] = {}
        self._versions: Dict[str, int] = {"payload": 1, "bird": 1, "curation": 1, "collection": 1}
        self._init_pragmas_and_schema()

    def _bump(self, *keys: str):
        with self.lock:
            for k in keys:
                self._versions[k] = self._versions.get(k, 0) + 1
            if "payload" in keys:
                self._payload_cache.clear()

    def get_versions(self) -> Dict[str, int]:
        with self.lock:
            return dict(self._versions)

    def _invalidate_payload_cache(self):
        self._bump("payload")

    def _init_pragmas_and_schema(self):
        with self.lock, self.conn:
            self.conn.execute("PRAGMA journal_mode = WAL;")
            self.conn.execute("PRAGMA foreign_keys = OFF;")
            self.conn.execute("PRAGMA synchronous = NORMAL;")

            # Base Tables (macOS-compatible)
            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS volume_root (
                id TEXT PRIMARY KEY,
                os_volume_uuid TEXT,
                mount_path TEXT NOT NULL,
                display_label TEXT,
                fs_type TEXT,
                last_seen_date REAL
            );
            """)

            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS asset_record (
                id TEXT PRIMARY KEY,
                kind TEXT NOT NULL,
                display_title TEXT NOT NULL,
                creation_date REAL,
                primary_root_id TEXT,
                FOREIGN KEY (primary_root_id) REFERENCES volume_root(id) ON DELETE SET NULL
            );
            """)

            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS resource_record (
                id TEXT PRIMARY KEY,
                asset_id TEXT NOT NULL,
                file_path TEXT NOT NULL,
                role TEXT NOT NULL,
                byte_size INTEGER,
                file_hash TEXT,
                FOREIGN KEY (asset_id) REFERENCES asset_record(id) ON DELETE CASCADE
            );
            """)

            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS photo_metadata (
                id TEXT PRIMARY KEY,
                asset_id TEXT NOT NULL,
                width INTEGER,
                height INTEGER,
                iso INTEGER,
                aperture REAL,
                shutter_speed TEXT,
                focal_length REAL,
                camera_model TEXT,
                lens_model TEXT,
                has_raw_component INTEGER DEFAULT 0,
                is_burst_lead INTEGER DEFAULT 0,
                burst_group_id TEXT,
                FOREIGN KEY (asset_id) REFERENCES asset_record(id) ON DELETE CASCADE
            );
            """)

            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS film_scene (
                id TEXT PRIMARY KEY,
                asset_id TEXT NOT NULL,
                timestamp_seconds REAL NOT NULL,
                keyframe_thumb_path TEXT,
                visual_mood_tags TEXT,
                dialogue_snippet TEXT,
                FOREIGN KEY (asset_id) REFERENCES asset_record(id) ON DELETE CASCADE
            );
            """)

            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS film_rating (
                asset_id TEXT PRIMARY KEY,
                user_rating INTEGER NOT NULL,
                updated_date REAL,
                FOREIGN KEY (asset_id) REFERENCES asset_record(id) ON DELETE CASCADE
            );
            """)

            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS bird_observation (
                id TEXT PRIMARY KEY,
                asset_id TEXT NOT NULL,
                scientific_name TEXT NOT NULL,
                common_name_zh TEXT,
                common_name_en TEXT,
                family TEXT,
                state TEXT NOT NULL,
                confidence REAL NOT NULL,
                logit REAL NOT NULL,
                observation_date REAL,
                FOREIGN KEY (asset_id) REFERENCES asset_record(id) ON DELETE CASCADE
            );
            """)

            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS playback_state (
                resource_id TEXT PRIMARY KEY,
                asset_id TEXT NOT NULL,
                resume_time_seconds REAL NOT NULL,
                selected_audio_track INTEGER DEFAULT 0,
                selected_subtitle_track INTEGER DEFAULT 0,
                updated_date REAL,
                FOREIGN KEY (resource_id) REFERENCES resource_record(id) ON DELETE CASCADE
            );
            """)

            self.conn.execute("""
            CREATE VIRTUAL TABLE IF NOT EXISTS fts_catalog USING fts5(
                content_title,
                content_text,
                media_kind,
                asset_id UNINDEXED,
                tokens,
                tokenize='unicode61'
            );
            """)

            # --- Windows edition library tables ---
            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS library_root (
                id TEXT PRIMARY KEY,
                path TEXT NOT NULL UNIQUE,
                added_date REAL,
                last_scan_date REAL,
                last_scan_summary TEXT
            );
            """)

            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS asset_payload (
                asset_id TEXT PRIMARY KEY,
                root_id TEXT NOT NULL,
                kind TEXT NOT NULL,
                sort_key REAL,
                payload TEXT NOT NULL
            );
            """)
            self.conn.execute("CREATE INDEX IF NOT EXISTS idx_asset_payload_root ON asset_payload(root_id);")
            self.conn.execute("CREATE INDEX IF NOT EXISTS idx_asset_payload_kind ON asset_payload(kind, sort_key);")
            self.conn.execute("CREATE INDEX IF NOT EXISTS idx_resource_asset ON resource_record(asset_id);")
            self.conn.execute("CREATE INDEX IF NOT EXISTS idx_resource_size ON resource_record(byte_size);")
            self.conn.execute("CREATE INDEX IF NOT EXISTS idx_bird_asset ON bird_observation(asset_id);")

            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS bird_analysis_log (
                asset_id TEXT PRIMARY KEY,
                state TEXT NOT NULL,
                analyzed_date REAL
            );
            """)

            self.conn.execute("""
            CREATE VIRTUAL TABLE IF NOT EXISTS fts_library USING fts5(
                title,
                body,
                kind UNINDEXED,
                asset_id UNINDEXED,
                root_id UNINDEXED,
                ref UNINDEXED,
                tokens,
                tokenize='unicode61'
            );
            """)

            # --- v1.2 Additive Curation, Bird Extra, Probe, Network & Transcoder Tables ---
            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS asset_curation (
                asset_id TEXT PRIMARY KEY,
                rating INTEGER DEFAULT 0,
                favorite INTEGER DEFAULT 0,
                tags_json TEXT DEFAULT '[]',
                notes TEXT DEFAULT '',
                watched INTEGER DEFAULT 0,
                updated_date REAL
            );
            """)

            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS collection (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                description TEXT DEFAULT '',
                color TEXT DEFAULT 'sky',
                created_date REAL,
                updated_date REAL
            );
            """)

            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS collection_item (
                collection_id TEXT NOT NULL,
                asset_id TEXT NOT NULL,
                added_date REAL,
                PRIMARY KEY (collection_id, asset_id)
            );
            """)

            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS bird_observation_extra (
                obs_id TEXT PRIMARY KEY,
                notes TEXT DEFAULT '',
                crop_json TEXT,
                inference_mode TEXT,
                peak_cosine REAL,
                confidence_tier TEXT,
                order_name TEXT,
                family_zh TEXT
            );
            """)

            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS bird_embedding (
                asset_id TEXT PRIMARY KEY,
                embedding BLOB NOT NULL,
                scientific_name TEXT,
                confirmed INTEGER DEFAULT 0,
                updated_date REAL
            );
            """)

            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS media_probe_cache (
                resource_id TEXT PRIMARY KEY,
                mtime REAL,
                size INTEGER,
                probe_json TEXT NOT NULL,
                updated_date REAL
            );
            """)

            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS network_node (
                id TEXT PRIMARY KEY,
                node_type TEXT NOT NULL,
                name TEXT NOT NULL,
                url TEXT NOT NULL,
                api_key TEXT DEFAULT '',
                username TEXT DEFAULT '',
                read_only INTEGER DEFAULT 1,
                status TEXT DEFAULT 'UNKNOWN',
                last_checked REAL,
                last_latency_ms INTEGER,
                last_info_json TEXT,
                created_date REAL
            );
            """)

            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS transcode_job (
                id TEXT PRIMARY KEY,
                asset_id TEXT,
                resource_id TEXT,
                title TEXT NOT NULL,
                source_path TEXT NOT NULL,
                output_path TEXT NOT NULL,
                preset_id TEXT NOT NULL,
                preset_name TEXT NOT NULL,
                status TEXT NOT NULL,
                progress REAL DEFAULT 0,
                fps REAL DEFAULT 0,
                speed TEXT DEFAULT '',
                eta TEXT DEFAULT '',
                source_bytes INTEGER DEFAULT 0,
                output_bytes INTEGER DEFAULT 0,
                error TEXT,
                created_date REAL,
                finished_date REAL
            );
            """)

            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS dir_scan_cache (
                root_id TEXT NOT NULL,
                dir_path TEXT NOT NULL,
                dir_mtime REAL NOT NULL,
                entry_count INTEGER NOT NULL,
                scanned_at REAL,
                PRIMARY KEY (root_id, dir_path)
            );
            """)

            self.conn.execute("""
            CREATE TABLE IF NOT EXISTS photo_dhash (
                asset_id TEXT PRIMARY KEY,
                resource_id TEXT,
                mtime REAL,
                dhash_int INTEGER NOT NULL,
                sharpness REAL DEFAULT 0,
                updated_date REAL
            );
            """)

            # Backward-compatible migration: track dir_path on asset_payload for fast incremental scans
            cols = {r["name"] for r in self.conn.execute("PRAGMA table_info(asset_payload);").fetchall()}
            if "dir_path" not in cols:
                self.conn.execute("ALTER TABLE asset_payload ADD COLUMN dir_path TEXT;")
            self.conn.execute("CREATE INDEX IF NOT EXISTS idx_asset_payload_root_dir ON asset_payload (root_id, dir_path);")
            self.conn.execute("CREATE INDEX IF NOT EXISTS idx_asset_payload_kind_sort ON asset_payload (kind, sort_key DESC);")

    # ------------------------------------------------------------------
    # Bilingual CJK + Latin FTS5 Search
    # ------------------------------------------------------------------

    @staticmethod
    def tokenize_cjk_and_latin(text: str) -> str:
        if not text:
            return ""
        tokens = []
        normalized = unicodedata.normalize("NFKC", text)
        latin_words = re.findall(r"[A-Za-z0-9_]+", normalized)
        tokens.extend([w.lower() for w in latin_words])
        cjk_chars = [c for c in normalized if "一" <= c <= "鿿" or "぀" <= c <= "ヿ"]
        tokens.extend(cjk_chars)
        for i in range(len(cjk_chars) - 1):
            tokens.append(f"{cjk_chars[i]}{cjk_chars[i + 1]}")
        return " ".join(tokens)

    def index_asset_fts(self, asset_id: str, title: str, text_content: str, kind: str):
        full_text = f"{title} {text_content}"
        tokenized = self.tokenize_cjk_and_latin(full_text)
        with self.lock, self.conn:
            self.conn.execute("DELETE FROM fts_catalog WHERE asset_id = ?;", (asset_id,))
            self.conn.execute(
                "INSERT INTO fts_catalog (content_title, content_text, media_kind, asset_id, tokens) VALUES (?, ?, ?, ?, ?);",
                (title, text_content, kind, asset_id, tokenized),
            )

    def _match_expression(self, query: str) -> Optional[str]:
        tokenized_q = self.tokenize_cjk_and_latin(query)
        if not tokenized_q:
            return None
        return " OR ".join([f'"{t}"*' for t in tokenized_q.split()])

    def search_fts(self, query: str, limit: int = 50, kinds: Optional[List[str]] = None) -> List[Dict]:
        match_expr = self._match_expression(query)
        if not match_expr:
            return []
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
            rows = self.conn.execute(sql, params).fetchall()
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

    def insert_asset(self, asset_id: str, kind: str, display_title: str, creation_date: float, primary_root_id: Optional[str] = None):
        with self.lock, self.conn:
            self.conn.execute(
                "INSERT OR REPLACE INTO asset_record (id, kind, display_title, creation_date, primary_root_id) VALUES (?, ?, ?, ?, ?);",
                (asset_id, kind, display_title, creation_date, primary_root_id),
            )

    def insert_resource(self, res_id: str, asset_id: str, file_path: str, role: str, byte_size: int = 0, file_hash: str = ""):
        with self.lock, self.conn:
            self.conn.execute(
                "INSERT OR REPLACE INTO resource_record (id, asset_id, file_path, role, byte_size, file_hash) VALUES (?, ?, ?, ?, ?, ?);",
                (res_id, asset_id, file_path, role, byte_size, file_hash),
            )

    def insert_photo_metadata(self, meta_id: str, asset_id: str, width: int, height: int, iso: int,
                              aperture: float, shutter: str, focal: float, camera: str, lens: str,
                              has_raw: bool, is_burst_lead: bool = False, burst_group_id: Optional[str] = None):
        with self.lock, self.conn:
            self.conn.execute("""
                INSERT OR REPLACE INTO photo_metadata
                (id, asset_id, width, height, iso, aperture, shutter_speed, focal_length, camera_model, lens_model, has_raw_component, is_burst_lead, burst_group_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
            """, (meta_id, asset_id, width, height, iso, aperture, shutter, focal, camera, lens, int(has_raw), int(is_burst_lead), burst_group_id))

    # ------------------------------------------------------------------
    # Bird Observations, Field Notes, Checklist / Life List
    # ------------------------------------------------------------------

    def insert_bird_observation(
        self,
        obs_id: str,
        asset_id: str,
        sci_name: str,
        zh_name: Optional[str],
        en_name: Optional[str],
        family: Optional[str],
        state: str,
        conf: float,
        logit: float,
        obs_date: float,
        extra: Optional[Dict] = None,
    ):
        with self.lock, self.conn:
            self.conn.execute("""
                INSERT OR REPLACE INTO bird_observation
                (id, asset_id, scientific_name, common_name_zh, common_name_en, family, state, confidence, logit, observation_date)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
            """, (obs_id, asset_id, sci_name, zh_name, en_name, family, state, conf, logit, obs_date))
            if extra is not None:
                self.conn.execute("""
                    INSERT OR REPLACE INTO bird_observation_extra
                    (obs_id, notes, crop_json, inference_mode, peak_cosine, confidence_tier, order_name, family_zh)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?);
                """, (
                    obs_id,
                    extra.get("notes") or "",
                    json.dumps(extra["crop"]) if extra.get("crop") else None,
                    extra.get("inferenceMode"),
                    extra.get("peakCosine"),
                    extra.get("confidenceTier"),
                    extra.get("order"),
                    extra.get("familyZH"),
                ))
        self._bump("bird")

    def delete_bird_observation(self, obs_id: Optional[str] = None, asset_id: Optional[str] = None):
        with self.lock, self.conn:
            if obs_id:
                self.conn.execute("DELETE FROM bird_observation_extra WHERE obs_id = ?;", (obs_id,))
                self.conn.execute("DELETE FROM bird_observation WHERE id = ?;", (obs_id,))
            elif asset_id:
                ids = [r["id"] for r in self.conn.execute("SELECT id FROM bird_observation WHERE asset_id = ?;", (asset_id,))]
                for oid in ids:
                    self.conn.execute("DELETE FROM bird_observation_extra WHERE obs_id = ?;", (oid,))
                self.conn.execute("DELETE FROM bird_observation WHERE asset_id = ?;", (asset_id,))
        self._bump("bird")

    def log_bird_analysis(self, asset_id: str, state: str, when: float):
        with self.lock, self.conn:
            self.conn.execute(
                "INSERT OR REPLACE INTO bird_analysis_log (asset_id, state, analyzed_date) VALUES (?, ?, ?);",
                (asset_id, state, when),
            )

    def analyzed_bird_assets(self) -> set:
        with self.lock:
            rows = self.conn.execute("SELECT asset_id FROM bird_analysis_log;").fetchall()
        return {r["asset_id"] for r in rows}

    def get_bird_observations(self) -> Dict[str, Dict]:
        """Latest observation per asset. A user-confirmed observation (id suffix ':confirmed') wins over ':auto'."""
        with self.lock:
            rows = self.conn.execute("""
                SELECT o.*, e.notes, e.crop_json, e.inference_mode, e.peak_cosine,
                       e.confidence_tier, e.order_name, e.family_zh
                FROM bird_observation o
                LEFT JOIN bird_observation_extra e ON e.obs_id = o.id;
            """).fetchall()
        by_asset: Dict[str, Dict] = {}
        for row in rows:
            confirmed = row["id"].endswith(":confirmed")
            current = by_asset.get(row["asset_id"])
            if current and current["confirmed"] and not confirmed:
                continue
            by_asset[row["asset_id"]] = {
                "id": row["id"],
                "scientificName": row["scientific_name"],
                "commonNameZH": row["common_name_zh"],
                "commonNameEN": row["common_name_en"],
                "family": row["family"],
                "familyZH": row["family_zh"],
                "order": row["order_name"],
                "state": row["state"],
                "confidence": row["confidence"],
                "logit": row["logit"],
                "confirmed": confirmed,
                "observationDate": row["observation_date"],
                "notes": row["notes"] or "",
                "crop": json.loads(row["crop_json"]) if row["crop_json"] else None,
                "inferenceMode": row["inference_mode"],
                "peakCosine": row["peak_cosine"],
                "confidenceTier": row["confidence_tier"],
            }
        return by_asset

    def list_bird_observations(
        self,
        limit: int = 500,
        species: Optional[str] = None,
        family: Optional[str] = None,
        confirmed_only: bool = False,
        search: Optional[str] = None,
    ) -> List[Dict]:
        """Deduplicated observations (confirmed wins per asset), joined with image resource & extra notes."""
        with self.lock:
            rows = self.conn.execute("""
                SELECT o.*, e.notes, e.crop_json, e.inference_mode, e.peak_cosine,
                       e.confidence_tier, e.order_name, e.family_zh,
                       a.display_title AS filename,
                       (
                           SELECT r.id FROM resource_record r
                           WHERE r.asset_id = o.asset_id AND r.role IN ('primaryOriginal', 'birdSource', 'rawComponent')
                           ORDER BY CASE r.role WHEN 'primaryOriginal' THEN 0 WHEN 'birdSource' THEN 1 ELSE 2 END LIMIT 1
                       ) AS resource_id
                FROM bird_observation o
                LEFT JOIN bird_observation_extra e ON e.obs_id = o.id
                LEFT JOIN asset_record a ON a.id = o.asset_id
                ORDER BY o.observation_date DESC;
            """).fetchall()

        # Deduplicate per asset (confirmed wins over auto) while keeping latest order
        by_asset: Dict[str, Dict] = {}
        order_ids: List[str] = []
        for r in rows:
            aid = r["asset_id"]
            confirmed = r["id"].endswith(":confirmed")
            item = {
                "id": r["id"],
                "assetId": aid,
                "filename": r["filename"],
                "scientificName": r["scientific_name"],
                "commonNameZH": r["common_name_zh"],
                "commonNameEN": r["common_name_en"],
                "family": r["family"],
                "familyZH": r["family_zh"],
                "order": r["order_name"],
                "state": r["state"],
                "confidence": r["confidence"],
                "logit": r["logit"],
                "observationDate": r["observation_date"],
                "confirmed": confirmed,
                "resourceId": r["resource_id"],
                "notes": r["notes"] or "",
                "crop": json.loads(r["crop_json"]) if r["crop_json"] else None,
                "inferenceMode": r["inference_mode"],
                "peakCosine": r["peak_cosine"],
                "confidenceTier": r["confidence_tier"],
            }
            existing = by_asset.get(aid)
            if existing is None:
                by_asset[aid] = item
                order_ids.append(aid)
            elif confirmed and not existing["confirmed"]:
                by_asset[aid] = item

        ql = (search or "").strip().lower()
        sp_l = (species or "").strip().lower()
        fam_l = (family or "").strip().lower()
        out = []
        for aid in order_ids:
            o = by_asset[aid]
            if confirmed_only and not o["confirmed"]:
                continue
            if sp_l and (o["scientificName"] or "").lower() != sp_l:
                continue
            if fam_l and (o["family"] or "").lower() != fam_l and (o["familyZH"] or "").lower() != fam_l:
                continue
            if ql:
                hay = " ".join(filter(None, [
                    o["scientificName"], o["commonNameZH"], o["commonNameEN"],
                    o["family"], o["familyZH"], o["notes"], o["filename"],
                ])).lower()
                if ql not in hay:
                    continue
            out.append(o)
            if len(out) >= limit:
                break
        return out

    def get_bird_checklist(self, taxonomy_by_sci: Optional[Dict[str, Dict]] = None) -> Dict:
        """Aggregates an ornithological Life List across all bird observations."""
        obs = self.list_bird_observations(limit=50000)
        by_species: Dict[str, Dict] = {}
        families: Counter = Counter()
        confirmed_total = 0

        for o in obs:
            sci = o["scientificName"]
            if not sci or sci.endswith("sp.") or sci == "Aves indet.":
                continue
            if o["confirmed"]:
                confirmed_total += 1
            tax = (taxonomy_by_sci or {}).get(sci, {})
            fam = o.get("family") or tax.get("family") or "Aves"
            fam_zh = o.get("familyZH") or tax.get("familyZH") or "鸟纲"
            zh = o.get("commonNameZH") or tax.get("commonNameZH") or sci
            en = o.get("commonNameEN") or tax.get("commonNameEN") or sci
            order = o.get("order") or tax.get("order") or ""
            order_zh = tax.get("orderZH") or ""

            entry = by_species.get(sci)
            if entry is None:
                entry = {
                    "scientificName": sci,
                    "commonNameZH": zh,
                    "commonNameEN": en,
                    "family": fam,
                    "familyZH": fam_zh,
                    "order": order,
                    "orderZH": order_zh,
                    "count": 0,
                    "confirmedCount": 0,
                    "maxConfidence": 0.0,
                    "firstSeen": o["observationDate"],
                    "lastSeen": o["observationDate"],
                    "sampleResourceId": o["resourceId"],
                    "sampleAssetId": o["assetId"],
                }
                by_species[sci] = entry
            entry["count"] += 1
            if o["confirmed"]:
                entry["confirmedCount"] += 1
            if o["confidence"] > entry["maxConfidence"]:
                entry["maxConfidence"] = o["confidence"]
                if o["resourceId"]:
                    entry["sampleResourceId"] = o["resourceId"]
                    entry["sampleAssetId"] = o["assetId"]
            if o["observationDate"]:
                if not entry["firstSeen"] or o["observationDate"] < entry["firstSeen"]:
                    entry["firstSeen"] = o["observationDate"]
                if not entry["lastSeen"] or o["observationDate"] > entry["lastSeen"]:
                    entry["lastSeen"] = o["observationDate"]
            families[(fam, fam_zh)] += 1

        species_list = sorted(by_species.values(), key=lambda x: (-x["count"], -x["maxConfidence"], x["scientificName"]))
        family_breakdown = [
            {"family": f, "familyZH": fzh, "sightings": cnt,
             "speciesCount": sum(1 for s in species_list if s["family"] == f)}
            for (f, fzh), cnt in families.most_common()
        ]
        return {
            "totalObservations": len(obs),
            "confirmedObservations": confirmed_total,
            "uniqueSpecies": len(species_list),
            "uniqueFamilies": len(family_breakdown),
            "species": species_list,
            "families": family_breakdown,
        }

    # ------------------------------------------------------------------
    # Universal Curation (Ratings, Favorites, Tags, Notes, Watched) & Collections
    # ------------------------------------------------------------------

    def get_all_curations(self) -> Dict[str, Dict]:
        with self.lock:
            cur_rows = self.conn.execute("SELECT * FROM asset_curation;").fetchall()
            try:
                fr_rows = self.conn.execute("SELECT asset_id, user_rating FROM film_rating;").fetchall()
            except sqlite3.OperationalError:
                fr_rows = []
        out: Dict[str, Dict] = {}
        for r in fr_rows:
            out[r["asset_id"]] = {
                "rating": int(r["user_rating"] or 0),
                "favorite": False,
                "tags": [],
                "notes": "",
                "watched": False,
            }
        for r in cur_rows:
            try:
                tags = json.loads(r["tags_json"] or "[]")
            except Exception:
                tags = []
            prev = out.get(r["asset_id"], {})
            rating = int(r["rating"]) if r["rating"] is not None else int(prev.get("rating", 0))
            out[r["asset_id"]] = {
                "rating": rating,
                "favorite": bool(r["favorite"]),
                "tags": tags if isinstance(tags, list) else [],
                "notes": r["notes"] or "",
                "watched": bool(r["watched"]),
            }
        return out

    def get_curation(self, asset_id: str) -> Dict:
        with self.lock:
            row = self.conn.execute("SELECT * FROM asset_curation WHERE asset_id = ?;", (asset_id,)).fetchone()
            fr = self.conn.execute("SELECT user_rating FROM film_rating WHERE asset_id = ?;", (asset_id,)).fetchone()
        if row:
            try:
                tags = json.loads(row["tags_json"] or "[]")
            except Exception:
                tags = []
            return {
                "assetId": asset_id,
                "rating": int(row["rating"] or (fr["user_rating"] if fr else 0)),
                "favorite": bool(row["favorite"]),
                "tags": tags if isinstance(tags, list) else [],
                "notes": row["notes"] or "",
                "watched": bool(row["watched"]),
            }
        return {
            "assetId": asset_id,
            "rating": int(fr["user_rating"]) if fr else 0,
            "favorite": False,
            "tags": [],
            "notes": "",
            "watched": False,
        }

    def set_curation(
        self,
        asset_id: str,
        rating: Optional[int] = None,
        favorite: Optional[bool] = None,
        tags: Optional[List[str]] = None,
        notes: Optional[str] = None,
        watched: Optional[bool] = None,
    ) -> Dict:
        cur = self.get_curation(asset_id)
        if rating is not None:
            cur["rating"] = max(0, min(5, int(rating)))
        if favorite is not None:
            cur["favorite"] = bool(favorite)
        if tags is not None:
            cleaned = []
            for t in tags:
                s = str(t).strip()
                if s and s not in cleaned:
                    cleaned.append(s)
            cur["tags"] = cleaned[:30]
        if notes is not None:
            cur["notes"] = str(notes)[:2000]
        if watched is not None:
            cur["watched"] = bool(watched)
        now = time.time()
        with self.lock, self.conn:
            self.conn.execute("""
                INSERT OR REPLACE INTO asset_curation (asset_id, rating, favorite, tags_json, notes, watched, updated_date)
                VALUES (?, ?, ?, ?, ?, ?, ?);
            """, (asset_id, cur["rating"], int(cur["favorite"]), json.dumps(cur["tags"], ensure_ascii=False),
                  cur["notes"], int(cur["watched"]), now))
            if rating is not None:
                if cur["rating"] > 0:
                    self.conn.execute(
                        "INSERT OR REPLACE INTO film_rating (asset_id, user_rating, updated_date) VALUES (?, ?, ?);",
                        (asset_id, cur["rating"], now),
                    )
                else:
                    self.conn.execute("DELETE FROM film_rating WHERE asset_id = ?;", (asset_id,))
        self._bump("curation")
        return cur

    # --- Collections ---

    def list_collections(self) -> List[Dict]:
        with self.lock:
            rows = self.conn.execute("""
                SELECT c.*, COUNT(ci.asset_id) AS item_count
                FROM collection c
                LEFT JOIN collection_item ci ON ci.collection_id = c.id
                GROUP BY c.id
                ORDER BY c.updated_date DESC;
            """).fetchall()
        return [{
            "id": r["id"],
            "name": r["name"],
            "description": r["description"] or "",
            "color": r["color"] or "sky",
            "itemCount": int(r["item_count"] or 0),
            "createdDate": r["created_date"],
            "updatedDate": r["updated_date"],
        } for r in rows]

    def create_collection(self, col_id: str, name: str, description: str = "", color: str = "sky") -> Dict:
        now = time.time()
        with self.lock, self.conn:
            self.conn.execute(
                "INSERT OR REPLACE INTO collection (id, name, description, color, created_date, updated_date) VALUES (?, ?, ?, ?, ?, ?);",
                (col_id, name.strip(), description.strip(), color, now, now),
            )
        return {"id": col_id, "name": name.strip(), "description": description.strip(), "color": color, "itemCount": 0}

    def delete_collection(self, col_id: str):
        with self.lock, self.conn:
            self.conn.execute("DELETE FROM collection_item WHERE collection_id = ?;", (col_id,))
            self.conn.execute("DELETE FROM collection WHERE id = ?;", (col_id,))
        self._bump("collection")

    def modify_collection_item(self, col_id: str, asset_id: str, add: bool = True):
        now = time.time()
        with self.lock, self.conn:
            if add:
                self.conn.execute(
                    "INSERT OR REPLACE INTO collection_item (collection_id, asset_id, added_date) VALUES (?, ?, ?);",
                    (col_id, asset_id, now),
                )
            else:
                self.conn.execute(
                    "DELETE FROM collection_item WHERE collection_id = ? AND asset_id = ?;",
                    (col_id, asset_id),
                )
            self.conn.execute("UPDATE collection SET updated_date = ? WHERE id = ?;", (now, col_id))
        self._bump("collection")

    def get_collection_asset_ids(self, col_id: str) -> set:
        with self.lock:
            rows = self.conn.execute("SELECT asset_id FROM collection_item WHERE collection_id = ?;", (col_id,)).fetchall()
        return {r["asset_id"] for r in rows}

    def get_all_collection_memberships(self) -> Dict[str, List[str]]:
        with self.lock:
            rows = self.conn.execute("SELECT asset_id, collection_id FROM collection_item;").fetchall()
        out: Dict[str, List[str]] = defaultdict(list)
        for r in rows:
            out[r["asset_id"]].append(r["collection_id"])
        return out

    def batch_curate(
        self,
        asset_ids: List[str],
        rating: Optional[int] = None,
        favorite: Optional[bool] = None,
        add_tags: Optional[List[str]] = None,
        collection_id: Optional[str] = None,
    ) -> int:
        count = 0
        for aid in asset_ids:
            if not aid:
                continue
            if rating is not None or favorite is not None or add_tags:
                cur = self.get_curation(aid)
                merged_tags = None
                if add_tags:
                    merged_tags = list(dict.fromkeys((cur.get("tags") or []) + [str(t).strip() for t in add_tags if str(t).strip()]))
                self.set_curation(aid, rating=rating, favorite=favorite, tags=merged_tags)
            if collection_id:
                self.modify_collection_item(collection_id, aid, add=True)
            count += 1
        return count

    # ------------------------------------------------------------------
    # BioCLIP 2 Visual Embeddings (Similar Bird Search + Few-Shot Prototypes)
    # ------------------------------------------------------------------

    def upsert_bird_embedding(
        self,
        asset_id: str,
        vec: np.ndarray,
        scientific_name: Optional[str] = None,
        confirmed: Optional[bool] = None,
    ):
        blob = np.ascontiguousarray(vec, dtype=np.float32).tobytes()
        now = time.time()
        with self.lock, self.conn:
            existing = self.conn.execute("SELECT scientific_name, confirmed FROM bird_embedding WHERE asset_id = ?;", (asset_id,)).fetchone()
            keep_sci = scientific_name if scientific_name is not None else (existing["scientific_name"] if existing else None)
            keep_conf = int(confirmed) if confirmed is not None else (int(existing["confirmed"]) if existing else 0)
            self.conn.execute(
                "INSERT OR REPLACE INTO bird_embedding (asset_id, embedding, scientific_name, confirmed, updated_date) VALUES (?, ?, ?, ?, ?);",
                (asset_id, blob, keep_sci, keep_conf, now),
            )

    def mark_bird_embedding_confirmed(self, asset_id: str, scientific_name: str):
        with self.lock, self.conn:
            self.conn.execute(
                "UPDATE bird_embedding SET scientific_name = ?, confirmed = 1, updated_date = ? WHERE asset_id = ?;",
                (scientific_name, time.time(), asset_id),
            )

    def get_confirmed_species_embeddings(self) -> Dict[str, List[np.ndarray]]:
        with self.lock:
            rows = self.conn.execute(
                "SELECT scientific_name, embedding FROM bird_embedding WHERE confirmed = 1 AND scientific_name IS NOT NULL;"
            ).fetchall()
        grouped: Dict[str, List[np.ndarray]] = defaultdict(list)
        for r in rows:
            vec = np.frombuffer(r["embedding"], dtype=np.float32)
            if vec.shape == (768,):
                grouped[r["scientific_name"]].append(vec.copy())
        return grouped

    def find_similar_birds(self, asset_id: str, limit: int = 12) -> List[Dict]:
        with self.lock:
            rows = self.conn.execute("""
                SELECT e.asset_id, e.embedding, e.scientific_name, e.confirmed,
                       a.display_title AS filename,
                       (
                           SELECT r.id FROM resource_record r
                           WHERE r.asset_id = e.asset_id AND r.role IN ('primaryOriginal', 'birdSource', 'rawComponent')
                           ORDER BY CASE r.role WHEN 'primaryOriginal' THEN 0 WHEN 'birdSource' THEN 1 ELSE 2 END LIMIT 1
                       ) AS resource_id
                FROM bird_embedding e
                LEFT JOIN asset_record a ON a.id = e.asset_id;
            """).fetchall()
        target_vec = None
        candidates = []
        for r in rows:
            v = np.frombuffer(r["embedding"], dtype=np.float32)
            if v.shape != (768,):
                continue
            if r["asset_id"] == asset_id:
                target_vec = v
            else:
                candidates.append((r, v))
        if target_vec is None or not candidates:
            return []
        mat = np.stack([v for _, v in candidates], axis=0)
        sims = mat @ target_vec
        order = np.argsort(sims)[::-1][:limit]
        out = []
        for i in order:
            r = candidates[int(i)][0]
            out.append({
                "assetId": r["asset_id"],
                "resourceId": r["resource_id"],
                "filename": r["filename"],
                "scientificName": r["scientific_name"],
                "confirmed": bool(r["confirmed"]),
                "similarity": round(float(sims[int(i)]), 4),
            })
        return out

    # ------------------------------------------------------------------
    # Playback State & Probe Cache
    # ------------------------------------------------------------------

    def update_playback_state(self, resource_id: str, asset_id: str, resume_time: float, audio_idx: int = 0, sub_idx: int = 0, timestamp: float = 0.0):
        with self.lock, self.conn:
            self.conn.execute("""
                INSERT OR REPLACE INTO playback_state
                (resource_id, asset_id, resume_time_seconds, selected_audio_track, selected_subtitle_track, updated_date)
                VALUES (?, ?, ?, ?, ?, ?);
            """, (resource_id, asset_id, resume_time, audio_idx, sub_idx, timestamp or time.time()))

    def get_playback_state(self, resource_id: str) -> Optional[Dict]:
        with self.lock:
            row = self.conn.execute("SELECT * FROM playback_state WHERE resource_id = ?;", (resource_id,)).fetchone()
        if row:
            return {
                "resourceId": row["resource_id"],
                "assetId": row["asset_id"],
                "resumeTimeSeconds": row["resume_time_seconds"],
                "selectedAudioTrack": row["selected_audio_track"],
                "selectedSubtitleTrack": row["selected_subtitle_track"],
            }
        return None

    def get_all_playback_states(self) -> Dict[str, float]:
        with self.lock:
            rows = self.conn.execute("SELECT resource_id, resume_time_seconds FROM playback_state;").fetchall()
        return {r["resource_id"]: float(r["resume_time_seconds"] or 0.0) for r in rows}

    def get_probe_cache(self, resource_id: str, mtime: float, size: int) -> Optional[Dict]:
        with self.lock:
            row = self.conn.execute("SELECT * FROM media_probe_cache WHERE resource_id = ?;", (resource_id,)).fetchone()
        if row and row["mtime"] == mtime and row["size"] == size:
            try:
                return json.loads(row["probe_json"])
            except Exception:
                return None
        return None

    def set_probe_cache(self, resource_id: str, mtime: float, size: int, probe_data: Dict):
        with self.lock, self.conn:
            self.conn.execute(
                "INSERT OR REPLACE INTO media_probe_cache (resource_id, mtime, size, probe_json, updated_date) VALUES (?, ?, ?, ?, ?);",
                (resource_id, mtime, size, json.dumps(probe_data, ensure_ascii=False), time.time()),
            )

    # ------------------------------------------------------------------
    # Network Nodes & Transcode Jobs
    # ------------------------------------------------------------------

    def list_network_nodes(self) -> List[Dict]:
        with self.lock:
            rows = self.conn.execute("SELECT * FROM network_node ORDER BY created_date ASC;").fetchall()
        out = []
        for r in rows:
            info = {}
            if r["last_info_json"]:
                try:
                    info = json.loads(r["last_info_json"])
                except Exception:
                    pass
            out.append({
                "id": r["id"],
                "type": r["node_type"],
                "name": r["name"],
                "url": r["url"],
                "hasApiKey": bool(r["api_key"]),
                "username": r["username"] or "",
                "readOnly": bool(r["read_only"]),
                "status": r["status"] or "UNKNOWN",
                "lastChecked": r["last_checked"],
                "latencyMs": r["last_latency_ms"],
                "info": info,
                "assets": info.get("assets", 0),
                "createdDate": r["created_date"],
            })
        return out

    def get_network_node_secret(self, node_id: str) -> Optional[Dict]:
        with self.lock:
            row = self.conn.execute("SELECT * FROM network_node WHERE id = ?;", (node_id,)).fetchone()
        return dict(row) if row else None

    def upsert_network_node(self, node_id: str, node_type: str, name: str, url: str,
                            api_key: str = "", username: str = "", read_only: bool = True) -> Dict:
        now = time.time()
        with self.lock, self.conn:
            existing = self.conn.execute("SELECT api_key, created_date, status, last_checked, last_latency_ms, last_info_json FROM network_node WHERE id = ?;", (node_id,)).fetchone()
            keep_key = api_key if api_key else (existing["api_key"] if existing else "")
            created = existing["created_date"] if existing else now
            status = existing["status"] if existing else "UNKNOWN"
            last_checked = existing["last_checked"] if existing else None
            last_latency = existing["last_latency_ms"] if existing else None
            last_info = existing["last_info_json"] if existing else None
            self.conn.execute("""
                INSERT OR REPLACE INTO network_node
                (id, node_type, name, url, api_key, username, read_only, status, last_checked, last_latency_ms, last_info_json, created_date)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
            """, (node_id, node_type, name, url, keep_key, username, int(read_only), status, last_checked, last_latency, last_info, created))
        return self.get_network_node_secret(node_id) or {}

    def update_network_node_status(self, node_id: str, status: str, latency_ms: Optional[int], info: Dict):
        with self.lock, self.conn:
            self.conn.execute(
                "UPDATE network_node SET status = ?, last_checked = ?, last_latency_ms = ?, last_info_json = ? WHERE id = ?;",
                (status, time.time(), latency_ms, json.dumps(info, ensure_ascii=False), node_id),
            )

    def delete_network_node(self, node_id: str):
        with self.lock, self.conn:
            self.conn.execute("DELETE FROM network_node WHERE id = ?;", (node_id,))

    def list_transcode_jobs(self, limit: int = 50) -> List[Dict]:
        with self.lock:
            rows = self.conn.execute("SELECT * FROM transcode_job ORDER BY created_date DESC LIMIT ?;", (limit,)).fetchall()
        return [{
            "id": r["id"],
            "assetId": r["asset_id"],
            "resourceId": r["resource_id"],
            "title": r["title"],
            "sourcePath": r["source_path"],
            "outputPath": r["output_path"],
            "presetId": r["preset_id"],
            "presetName": r["preset_name"],
            "status": r["status"],
            "progress": float(r["progress"] or 0.0),
            "fps": float(r["fps"] or 0.0),
            "speed": r["speed"] or "",
            "eta": r["eta"] or "",
            "sourceBytes": int(r["source_bytes"] or 0),
            "outputBytes": int(r["output_bytes"] or 0),
            "error": r["error"],
            "createdDate": r["created_date"],
            "finishedDate": r["finished_date"],
        } for r in rows]

    def upsert_transcode_job(self, job: Dict):
        with self.lock, self.conn:
            self.conn.execute("""
                INSERT OR REPLACE INTO transcode_job
                (id, asset_id, resource_id, title, source_path, output_path, preset_id, preset_name,
                 status, progress, fps, speed, eta, source_bytes, output_bytes, error, created_date, finished_date)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
            """, (
                job["id"], job.get("assetId"), job.get("resourceId"), job["title"],
                job["sourcePath"], job["outputPath"], job["presetId"], job["presetName"],
                job["status"], job.get("progress", 0.0), job.get("fps", 0.0), job.get("speed", ""),
                job.get("eta", ""), job.get("sourceBytes", 0), job.get("outputBytes", 0),
                job.get("error"), job.get("createdDate") or time.time(), job.get("finishedDate"),
            ))

    def delete_transcode_job(self, job_id: str):
        with self.lock, self.conn:
            self.conn.execute("DELETE FROM transcode_job WHERE id = ?;", (job_id,))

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
            self.conn.execute(
                "INSERT INTO library_root (id, path, added_date) VALUES (?, ?, ?);",
                (root_id, path, time.time()),
            )
            self.conn.execute(
                "INSERT OR REPLACE INTO volume_root (id, mount_path, display_label, last_seen_date) VALUES (?, ?, ?, ?);",
                (root_id, path, os.path.basename(path.rstrip("\\/")) or path, time.time()),
            )
        return {"id": root_id, "path": path}

    def remove_root(self, root_id: str):
        with self.lock, self.conn:
            self._clear_root_locked(root_id)
            self.conn.execute("DELETE FROM dir_scan_cache WHERE root_id = ?;", (root_id,))
            self.conn.execute("DELETE FROM library_root WHERE id = ?;", (root_id,))
            self.conn.execute("DELETE FROM volume_root WHERE id = ?;", (root_id,))
            self._bump("payload")

    def _clear_root_locked(self, root_id: str):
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

    def _insert_asset_bundle_locked(self, root_id: str, a: Dict):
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
            """, (a["assetId"] + ":meta", a["assetId"], meta.get("width"), meta.get("height"), meta.get("iso"),
                  meta.get("aperture"), meta.get("shutterSpeed"), meta.get("focalLength"), meta.get("cameraModel"),
                  meta.get("lensModel"), int(bool(meta.get("hasRawComponent"))), int(bool(meta.get("isBurstLead"))),
                  meta.get("burstGroupId")))
        dir_path = a.get("dirPath") or a.get("payload", {}).get("folderPath") or ""
        self.conn.execute(
            "INSERT OR REPLACE INTO asset_payload (asset_id, root_id, kind, sort_key, payload, dir_path) VALUES (?, ?, ?, ?, ?, ?);",
            (a["assetId"], root_id, a["kind"], a.get("sortKey") or 0.0, json.dumps(a["payload"], ensure_ascii=False), dir_path),
        )
        for title, body, kind, ref in a.get("fts", []):
            self.conn.execute(
                "INSERT INTO fts_library (title, body, kind, asset_id, root_id, ref, tokens) VALUES (?, ?, ?, ?, ?, ?, ?);",
                (title, body, kind, a["assetId"], root_id, json.dumps(ref, ensure_ascii=False) if ref else "",
                 self.tokenize_cjk_and_latin(f"{title} {body}")),
            )

    def get_dir_scan_cache(self, root_id: str) -> Dict[str, Tuple[float, int]]:
        with self.lock:
            rows = self.conn.execute(
                "SELECT dir_path, dir_mtime, entry_count FROM dir_scan_cache WHERE root_id = ?;",
                (root_id,),
            ).fetchall()
        return {r["dir_path"]: (float(r["dir_mtime"]), int(r["entry_count"])) for r in rows}

    def replace_root_contents(self, root_id: str, assets: List[Dict], summary: Dict, dir_signatures: Optional[Dict[str, Tuple[float, int]]] = None):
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
    ):
        """
        Incremental directory-level update: only replaces photo/film assets whose parent directory
        changed or was deleted, leaving untouched directories intact for 10x faster 70k+ rescans!
        """
        now = time.time()
        dirs_to_purge = list(set(dirty_dirs) | set(deleted_dirs))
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
                    self.conn.execute("DELETE FROM fts_library WHERE asset_id = ? AND root_id = ?;", (aid, root_id))
                    self.conn.execute("DELETE FROM resource_record WHERE asset_id = ?;", (aid,))
                    self.conn.execute("DELETE FROM photo_metadata WHERE asset_id = ?;", (aid,))
                    self.conn.execute("DELETE FROM asset_payload WHERE asset_id = ?;", (aid,))
                    self.conn.execute("DELETE FROM asset_record WHERE id = ?;", (aid,))
                if dp in deleted_dirs:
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

    # ------------------------------------------------------------------
    # Perceptual dHash Cache & Online Catalog Backup
    # ------------------------------------------------------------------

    def get_photo_dhashes(self) -> Dict[str, Tuple[float, int, float]]:
        with self.lock:
            rows = self.conn.execute("SELECT asset_id, mtime, dhash_int, sharpness FROM photo_dhash;").fetchall()
        return {r["asset_id"]: (float(r["mtime"] or 0.0), int(r["dhash_int"]), float(r["sharpness"] or 0.0)) for r in rows}

    def upsert_photo_dhashes(self, entries: List[Tuple[str, str, float, int, float]]):
        if not entries:
            return
        now = time.time()
        with self.lock, self.conn:
            self.conn.executemany(
                "INSERT OR REPLACE INTO photo_dhash (asset_id, resource_id, mtime, dhash_int, sharpness, updated_date) VALUES (?, ?, ?, ?, ?, ?);",
                [(aid, rid, mt, dh, sh, now) for (aid, rid, mt, dh, sh) in entries],
            )

    def create_backup(self, backup_dir: str, prefix: str = "localshelf_backup") -> Dict:
        """Creates a consistent live SQLite snapshot compressed into a timestamped ZIP archive."""
        os.makedirs(backup_dir, exist_ok=True)
        stamp = time.strftime("%Y%m%d_%H%M%S", time.localtime())
        tmp_sqlite = os.path.join(backup_dir, f"{prefix}_{stamp}.sqlite")
        zip_name = f"{prefix}_{stamp}.zip"
        zip_path = os.path.join(backup_dir, zip_name)
        if os.path.exists(zip_path):
            zip_name = f"{prefix}_{stamp}_{int((time.time() % 1) * 1000):03d}.zip"
            zip_path = os.path.join(backup_dir, zip_name)
        with self.lock:
            dst = sqlite3.connect(tmp_sqlite)
            try:
                self.conn.backup(dst)
            finally:
                dst.close()
        try:
            with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
                zf.write(tmp_sqlite, arcname="localshelf_catalog.sqlite")
        finally:
            try:
                os.remove(tmp_sqlite)
            except OSError:
                pass
        return {
            "filename": zip_name,
            "path": zip_path,
            "sizeBytes": os.path.getsize(zip_path),
            "createdAt": time.time(),
        }

    def restore_backup(self, backup_dir: str, filename: str) -> Dict:
        """
        Safely restores a timestamped backup ZIP live into the active SQLite connection.
        1. Validates filename strictly inside backup_dir (blocks traversal).
        2. Extracts & verifies SQLite integrity + LocalShelf schema tables.
        3. Creates an automatic pre-restore safety snapshot before overwriting.
        4. Copies via online sqlite3.Connection.backup() & invalidates all hot caches.
        """
        clean_name = os.path.basename(filename or "").strip()
        if not clean_name or clean_name != filename or not clean_name.endswith(".zip"):
            raise ValueError("Invalid backup filename")
        zip_path = os.path.join(backup_dir, clean_name)
        if not os.path.isfile(zip_path):
            raise FileNotFoundError(f"Backup not found: {clean_name}")

        tmp_restore = os.path.join(backup_dir, f".restore_tmp_{int(time.time() * 1000)}.sqlite")
        try:
            with zipfile.ZipFile(zip_path, "r") as zf:
                if "localshelf_catalog.sqlite" not in zf.namelist():
                    raise ValueError("Backup archive does not contain localshelf_catalog.sqlite")
                with zf.open("localshelf_catalog.sqlite") as src_f, open(tmp_restore, "wb") as dst_f:
                    while True:
                        chunk = src_f.read(1024 * 1024)
                        if not chunk:
                            break
                        dst_f.write(chunk)

            # Integrity & schema verification before touching live DB
            chk_conn = sqlite3.connect(tmp_restore)
            try:
                integrity = chk_conn.execute("PRAGMA integrity_check;").fetchone()
                if not integrity or str(integrity[0]).lower() != "ok":
                    raise ValueError(f"Backup SQLite integrity check failed: {integrity}")
                tables = {r[0] for r in chk_conn.execute("SELECT name FROM sqlite_master WHERE type='table';").fetchall()}
                required = {"asset_record", "asset_payload", "library_root"}
                if not required.issubset(tables):
                    raise ValueError("Backup archive is missing required LocalShelf catalog tables")
            finally:
                chk_conn.close()

            # Automatic pre-restore safety backup so the user can always roll back
            safety = self.create_backup(backup_dir, prefix="localshelf_pre_restore")

            with self.lock:
                src_conn = sqlite3.connect(tmp_restore)
                try:
                    src_conn.backup(self.conn)
                    self.conn.commit()
                finally:
                    src_conn.close()
                self._payload_cache.clear()
                for k in self._versions:
                    self._versions[k] += 1
            # Ensure newer schema tables/columns exist if restoring an older backup
            self._init_pragmas_and_schema()
            with self.lock:
                counts = {
                    r["kind"]: int(r["n"])
                    for r in self.conn.execute("SELECT kind, COUNT(*) AS n FROM asset_payload GROUP BY kind;").fetchall()
                }
            return {
                "restoredFrom": clean_name,
                "safetyBackup": safety,
                "counts": counts,
            }
        finally:
            try:
                if os.path.exists(tmp_restore):
                    os.remove(tmp_restore)
            except OSError:
                pass

    def index_embedded_film_quotes(self, asset_id: str, film_title: str, cues: List[Dict]) -> Dict:
        """
        Indexes dialogue cues extracted from an embedded MKV/MP4 subtitle track into FTS5
        and attaches representative scenes/quotes to the film's cached catalog payload.
        Strictly ADR-001 compliant: never writes to the media source directory.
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

        # Pick up to 24 evenly spaced representative lines for the film's scenes/quotes view
        step = max(1, len(cues) // 24)
        sampled = cues[::step][:24]
        scenes = [
            {
                "timestamp": c["timestamp"],
                "title": c["text"][:140],
                "mood": "Embedded Sub",
                "seconds": c["seconds"],
            }
            for c in sampled
        ]
        quotes = [
            {
                "id": f"{asset_id}_emb_{i}",
                "film": film_title,
                "assetId": asset_id,
                "resourceId": payload.get("resourceId"),
                "playable": payload.get("playable"),
                "timestamp": c["timestamp"],
                "seconds": c["seconds"],
                "text": c["text"],
                "speaker": "Embedded Subtitle",
            }
            for i, c in enumerate(sampled[:16])
        ]
        payload["scenes"] = scenes
        payload["quotes"] = quotes

        # Batch insert up to 1,500 dialogue lines into fts_library for instant Ctrl+K & Quote Studio search
        # Store the real film asset_id & timestamp ref so search_everything enriches resourceId, playable & poster!
        root_id = row["root_id"]
        fts_cues = cues[:1500]
        fts_rows = []
        for c in fts_cues:
            title_col = f"{film_title} • {c['timestamp']}"
            txt_col = c["text"]
            ref_json = json.dumps({"timestamp": c["timestamp"], "seconds": c["seconds"], "film": film_title}, ensure_ascii=False)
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

    @staticmethod
    def list_backups(backup_dir: str) -> List[Dict]:
        if not os.path.isdir(backup_dir):
            return []
        out = []
        for fn in sorted(os.listdir(backup_dir), reverse=True):
            if not fn.endswith(".zip"):
                continue
            fp = os.path.join(backup_dir, fn)
            if os.path.isfile(fp):
                st = os.stat(fp)
                out.append({
                    "filename": fn,
                    "path": fp,
                    "sizeBytes": st.st_size,
                    "createdAt": st.st_mtime,
                })
        return out[:20]

    def get_payload(self, asset_id: str) -> Optional[Dict]:
        with self.lock:
            row = self.conn.execute("SELECT root_id, payload FROM asset_payload WHERE asset_id = ?;", (asset_id,)).fetchone()
        if not row:
            return None
        p = json.loads(row["payload"])
        if "rootId" not in p:
            p["rootId"] = row["root_id"]
        return p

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
    # Library Health Analytics & Read-Only Duplicate File Finder
    # ------------------------------------------------------------------

    def get_library_health(self, thumb_dir: str) -> Dict:
        with self.lock:
            kind_counts = {
                r["kind"]: int(r["n"])
                for r in self.conn.execute("SELECT kind, COUNT(*) AS n FROM asset_payload GROUP BY kind;")
            }
            size_by_kind = {
                r["kind"]: int(r["b"] or 0)
                for r in self.conn.execute("""
                    SELECT a.kind, SUM(r.byte_size) AS b
                    FROM resource_record r
                    JOIN asset_record a ON a.id = r.asset_id
                    WHERE a.primary_root_id IS NOT NULL
                    GROUP BY a.kind;
                """)
            }
            total_resources = self.conn.execute("""
                SELECT COUNT(*), COALESCE(SUM(r.byte_size), 0)
                FROM resource_record r
                JOIN asset_record a ON a.id = r.asset_id
                WHERE a.primary_root_id IS NOT NULL;
            """).fetchone()
            top_cameras = [
                {"name": r["camera_model"], "count": int(r["n"])}
                for r in self.conn.execute("""
                    SELECT camera_model, COUNT(*) AS n FROM photo_metadata
                    WHERE camera_model IS NOT NULL AND camera_model != ''
                    GROUP BY camera_model ORDER BY n DESC LIMIT 8;
                """)
            ]
            top_lenses = [
                {"name": r["lens_model"], "count": int(r["n"])}
                for r in self.conn.execute("""
                    SELECT lens_model, COUNT(*) AS n FROM photo_metadata
                    WHERE lens_model IS NOT NULL AND lens_model != ''
                    GROUP BY lens_model ORDER BY n DESC LIMIT 8;
                """)
            ]
            raw_count = self.conn.execute("SELECT COUNT(*) FROM photo_metadata WHERE has_raw_component = 1;").fetchone()[0]
            bird_obs = self.conn.execute("SELECT COUNT(DISTINCT asset_id), COUNT(DISTINCT scientific_name) FROM bird_observation;").fetchone()
            analyzed_count = self.conn.execute("SELECT COUNT(*) FROM bird_analysis_log;").fetchone()[0]
            curated = self.conn.execute("SELECT SUM(CASE WHEN favorite=1 THEN 1 ELSE 0 END), SUM(CASE WHEN rating>0 THEN 1 ELSE 0 END) FROM asset_curation;").fetchone()

        thumb_bytes = 0
        thumb_files = 0
        if os.path.isdir(thumb_dir):
            try:
                with os.scandir(thumb_dir) as it:
                    for e in it:
                        if e.is_file():
                            thumb_files += 1
                            thumb_bytes += e.stat().st_size
            except OSError:
                pass

        return {
            "counts": {
                "photos": kind_counts.get("photo", 0),
                "films": kind_counts.get("film", 0),
                "series": kind_counts.get("series", 0),
                "albums": kind_counts.get("album", 0),
                "resources": int(total_resources[0] or 0),
                "rawPairedPhotos": int(raw_count or 0),
                "birdPhotos": int(bird_obs[0] or 0),
                "birdSpecies": int(bird_obs[1] or 0),
                "birdAnalyzed": int(analyzed_count or 0),
                "favorites": int(curated[0] or 0),
                "rated": int(curated[1] or 0),
            },
            "storageBytes": {
                "total": int(total_resources[1] or 0),
                "photo": size_by_kind.get("photo", 0),
                "film": size_by_kind.get("film", 0),
                "series": size_by_kind.get("series", 0),
                "album": size_by_kind.get("album", 0),
                "thumbCache": thumb_bytes,
                "thumbFiles": thumb_files,
            },
            "topCameras": top_cameras,
            "topLenses": top_lenses,
        }

    @staticmethod
    def _fast_partial_hash(path: str, byte_size: int) -> Optional[str]:
        """Fast read-only fingerprint: SHA-256 of size + first 64KB + middle 64KB + last 64KB."""
        try:
            h = hashlib.sha256()
            h.update(str(byte_size).encode("ascii"))
            chunk = 65536
            with open(path, "rb") as f:
                h.update(f.read(chunk))
                if byte_size > chunk * 2:
                    f.seek(byte_size // 2)
                    h.update(f.read(chunk))
                if byte_size > chunk:
                    f.seek(max(0, byte_size - chunk))
                    h.update(f.read(chunk))
            return h.hexdigest()[:24]
        except OSError:
            return None

    def find_duplicate_files(self, limit: int = 80, min_bytes: int = 256 * 1024) -> Dict:
        """
        Finds likely duplicate media files across registered roots strictly read-only.
        Matches by identical byte_size first, then confirms via fast head/mid/tail SHA-256.
        """
        with self.lock:
            rows = self.conn.execute("""
                SELECT r.id, r.asset_id, r.file_path, r.role, r.byte_size, a.kind, a.display_title
                FROM resource_record r
                JOIN asset_record a ON a.id = r.asset_id
                WHERE r.byte_size >= ?
                  AND r.role IN ('primaryOriginal', 'rawComponent', 'episode', 'track')
                  AND r.byte_size IN (
                      SELECT byte_size FROM resource_record
                      WHERE byte_size >= ? AND role IN ('primaryOriginal', 'rawComponent', 'episode', 'track')
                      GROUP BY byte_size HAVING COUNT(*) > 1
                  )
                ORDER BY r.byte_size DESC
                LIMIT 1200;
            """, (min_bytes, min_bytes)).fetchall()

        by_size: Dict[int, List[Dict]] = defaultdict(list)
        for r in rows:
            by_size[int(r["byte_size"])].append(dict(r))

        groups = []
        reclaimable_bytes = 0
        for size, items in sorted(by_size.items(), key=lambda kv: -kv[0]):
            by_hash: Dict[str, List[Dict]] = defaultdict(list)
            for item in items:
                p = item["file_path"]
                if not os.path.isfile(p):
                    continue
                fp = self._fast_partial_hash(p, size)
                if fp:
                    by_hash[fp].append(item)
            for fp, dup_items in by_hash.items():
                # Deduplicate identical normalized paths
                uniq = {}
                for it in dup_items:
                    uniq[os.path.normcase(it["file_path"])] = it
                dups = list(uniq.values())
                if len(dups) < 2:
                    continue
                wasted = size * (len(dups) - 1)
                reclaimable_bytes += wasted
                groups.append({
                    "hash": fp,
                    "byteSize": size,
                    "wastedBytes": wasted,
                    "count": len(dups),
                    "kind": dups[0]["kind"],
                    "files": [
                        {
                            "resourceId": d["id"],
                            "assetId": d["asset_id"],
                            "path": d["file_path"],
                            "filename": os.path.basename(d["file_path"]),
                            "folder": os.path.dirname(d["file_path"]),
                            "role": d["role"],
                        }
                        for d in dups
                    ],
                })
                if len(groups) >= limit:
                    break
            if len(groups) >= limit:
                break

        return {
            "groupCount": len(groups),
            "reclaimableBytes": reclaimable_bytes,
            "groups": groups,
        }
