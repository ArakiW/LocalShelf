#!/usr/bin/env python3
"""
Windows/backend/core/db/schema.py

SQLite PRAGMAs, macOS-compatible & Windows-edition DDL, schema migrations,
version-keyed cache invalidation, and clean WAL-checkpoint shutdown.
"""

import logging
import sqlite3
from typing import Dict

logger = logging.getLogger(__name__)


class SchemaMixin:
    """Manages SQLite connection pragmas, DDL, schema migrations, versions, and close()."""

    def _bump(self, *keys: str) -> None:
        with self.lock:
            for k in keys:
                self._versions[k] = self._versions.get(k, 0) + 1
            if "payload" in keys:
                self._payload_cache.clear()
                self._read_caches.pop("bird_embeddings", None)
            if "bird" in keys:
                self._read_caches.pop("bird_obs", None)
                self._read_caches.pop("bird_summary", None)
                self._read_caches.pop("bird_embeddings", None)
            if "curation" in keys:
                self._read_caches.pop("curations", None)
            if "collection" in keys:
                self._read_caches.pop("memberships", None)
            if "playback" in keys:
                self._read_caches.pop("playback", None)

    def _bump_all(self) -> None:
        with self.lock:
            for k in list(self._versions.keys()):
                self._versions[k] = self._versions.get(k, 0) + 1
            self._payload_cache.clear()
            self._read_caches.clear()

    def get_versions(self) -> Dict[str, int]:
        with self.lock:
            return dict(self._versions)

    def _invalidate_payload_cache(self) -> None:
        self._bump("payload")

    def close(self) -> None:
        """Checkpoints the WAL cleanly and closes the SQLite connection (idempotent)."""
        with self.lock:
            if getattr(self, "_closed", False):
                return
            self._closed = True
            try:
                self.conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
            except sqlite3.Error as exc:
                logger.debug("WAL checkpoint on close skipped: %s", exc)
            try:
                self.conn.close()
            except sqlite3.Error as exc:
                logger.debug("SQLite close warning: %s", exc)

    def _init_pragmas_and_schema(self) -> None:
        with self.lock, self.conn:
            self.conn.execute("PRAGMA journal_mode = WAL;")
            self.conn.execute("PRAGMA foreign_keys = OFF;")
            self.conn.execute("PRAGMA synchronous = NORMAL;")
            self.conn.execute("PRAGMA busy_timeout = 10000;")
            self.conn.execute("PRAGMA temp_store = MEMORY;")

            # Base Tables (macOS localshelf_catalog.sqlite compatible)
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

            # Kept for macOS schema compatibility (Windows stores scenes inside asset_payload)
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

            # Kept for macOS schema compatibility; Windows search queries fts_library exclusively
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

            # --- Additive Curation, Bird Extra, Probe, Network & Transcoder Tables ---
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

            # Drop legacy duplicate index superseded by idx_asset_payload_kind_sort
            self.conn.execute("DROP INDEX IF EXISTS idx_asset_payload_kind;")

            self.conn.execute("CREATE INDEX IF NOT EXISTS idx_asset_payload_root ON asset_payload(root_id);")
            self.conn.execute("CREATE INDEX IF NOT EXISTS idx_asset_payload_root_dir ON asset_payload (root_id, dir_path);")
            self.conn.execute("CREATE INDEX IF NOT EXISTS idx_asset_payload_kind_sort ON asset_payload (kind, sort_key DESC);")
            self.conn.execute("CREATE INDEX IF NOT EXISTS idx_resource_asset ON resource_record(asset_id);")
            self.conn.execute("CREATE INDEX IF NOT EXISTS idx_resource_size ON resource_record(byte_size);")
            self.conn.execute("CREATE INDEX IF NOT EXISTS idx_bird_asset ON bird_observation(asset_id);")
