#!/usr/bin/env python3
"""
Windows/backend/core/db/backup_health_repo.py

Online SQLite catalog backup & integrity-verified live restore (RACE-05, SEC-07),
library health analytics, and strictly read-only duplicate file finder (BUG-11).
"""

import hashlib
import os
import sqlite3
import time
import uuid
import zipfile
from collections import defaultdict
from typing import Dict, List, Optional

MAX_BACKUP_UNCOMPRESSED_BYTES = 4 * 1024 * 1024 * 1024  # 4 GiB zip-bomb ceiling


class BackupHealthRepoMixin:
    """Repository methods for online SQLite backup/restore, library health, and duplicate detection."""

    def create_backup(self, backup_dir: str, prefix: str = "localshelf_backup") -> Dict:
        """Creates a consistent live SQLite snapshot compressed into a timestamped ZIP archive."""
        os.makedirs(backup_dir, exist_ok=True)
        stamp = time.strftime("%Y%m%d_%H%M%S", time.localtime())
        uniq = uuid.uuid4().hex[:8]
        tmp_sqlite = os.path.join(backup_dir, f".{prefix}_{stamp}_{uniq}.sqlite")
        zip_name = f"{prefix}_{stamp}.zip"
        zip_path = os.path.join(backup_dir, zip_name)
        if os.path.exists(zip_path):
            zip_name = f"{prefix}_{stamp}_{uniq}.zip"
            zip_path = os.path.join(backup_dir, zip_name)
        tmp_zip = f"{zip_path}.{uniq}.part"

        try:
            with self.lock:
                dst = sqlite3.connect(tmp_sqlite)
                try:
                    self.conn.backup(dst)
                finally:
                    dst.close()
            with zipfile.ZipFile(tmp_zip, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
                zf.write(tmp_sqlite, arcname="localshelf_catalog.sqlite")
            os.replace(tmp_zip, zip_path)
        except Exception:
            try:
                if os.path.exists(tmp_zip):
                    os.remove(tmp_zip)
            except OSError:
                pass
            raise
        finally:
            try:
                if os.path.exists(tmp_sqlite):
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
        1. Validates filename strictly inside backup_dir (blocks path traversal).
        2. Extracts with a 4 GiB zip-bomb ceiling and verifies SQLite integrity + LocalShelf schema tables.
        3. Under self.lock: creates automatic pre-restore safety snapshot, restores via sqlite3.backup(),
           runs _init_pragmas_and_schema() for forward migration, and invalidates all hot caches atomically.
        """
        clean_name = os.path.basename(filename or "").strip()
        if not clean_name or clean_name != filename or not clean_name.endswith(".zip"):
            raise ValueError("Invalid backup filename")
        zip_path = os.path.join(backup_dir, clean_name)
        if not os.path.isfile(zip_path):
            raise FileNotFoundError(f"Backup not found: {clean_name}")

        tmp_restore = os.path.join(backup_dir, f".restore_tmp_{uuid.uuid4().hex[:10]}.sqlite")
        try:
            with zipfile.ZipFile(zip_path, "r") as zf:
                try:
                    zinfo = zf.getinfo("localshelf_catalog.sqlite")
                except KeyError:
                    raise ValueError("Backup archive does not contain localshelf_catalog.sqlite")
                if zinfo.file_size > MAX_BACKUP_UNCOMPRESSED_BYTES:
                    raise ValueError("Backup archive exceeds maximum allowed uncompressed size (4 GB)")
                written = 0
                with zf.open(zinfo) as src_f, open(tmp_restore, "wb") as dst_f:
                    while True:
                        chunk = src_f.read(1024 * 1024)
                        if not chunk:
                            break
                        written += len(chunk)
                        if written > MAX_BACKUP_UNCOMPRESSED_BYTES:
                            raise ValueError("Backup archive exceeded maximum allowed uncompressed size (4 GB)")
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

            # Hold self.lock continuously across safety backup, online restore, schema migration & cache reset (RACE-05)
            with self.lock:
                safety = self.create_backup(backup_dir, prefix="localshelf_pre_restore")
                src_conn = sqlite3.connect(tmp_restore)
                try:
                    src_conn.backup(self.conn)
                    self.conn.commit()
                finally:
                    src_conn.close()
                self._init_pragmas_and_schema()
                self._bump_all()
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
            curated = self.conn.execute("""
                SELECT COALESCE(SUM(CASE WHEN favorite=1 THEN 1 ELSE 0 END), 0),
                       COALESCE(SUM(CASE WHEN rating>0 THEN 1 ELSE 0 END), 0)
                FROM asset_curation;
            """).fetchone()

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
        Limits distinct duplicate byte_size buckets (never splitting a size group mid-row, BUG-11),
        then confirms via fast head/mid/tail SHA-256.
        """
        max_size_buckets = max(limit * 4, 240)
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
                      ORDER BY byte_size DESC
                      LIMIT ?
                  )
                ORDER BY r.byte_size DESC;
            """, (min_bytes, min_bytes, max_size_buckets)).fetchall()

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
