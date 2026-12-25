#!/usr/bin/env python3
"""
Windows/backend/api/state.py

Runtime state container (`AppState`), bundled fixture registration, hot-cache registry,
and clean graceful shutdown lifecycle for LocalShelf Windows (v1.4.0).
"""

import logging
import mimetypes
import os
import threading
import time
from typing import Any, Dict, List, Optional

from core.database import CatalogDatabase
from core.library_scanner import LibraryScanner, media_url, resource_id, stable_id, thumb_url
from core.media_parser import MediaParser
from core.network_nodes import NetworkNodeManager
from core.photo_pairing import IMAGE_EXTENSIONS, RAW_EXTENSIONS, PhotoPairingEngine
from core.storage import WindowsStorageManager
from core.transcoder import HardwareTranscoder
from models.bioclip2_onnx import BioCLIP2ONNXClassifier

logger = logging.getLogger("localshelf.state")

VERSION = "1.4.0"
BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIXTURES_DIR = os.path.join(BACKEND_DIR, "fixtures")


def register_mime_types() -> None:
    for ext, mime in (
        (".mkv", "video/x-matroska"),
        (".flac", "audio/flac"),
        (".m4a", "audio/mp4"),
        (".opus", "audio/ogg"),
        (".webm", "video/webm"),
        (".m4v", "video/mp4"),
        (".ts", "video/mp2t"),
        (".heic", "image/heic"),
        (".webp", "image/webp"),
    ):
        mimetypes.add_type(mime, ext)


class AppState:
    """Shared service & hot-cache container passed explicitly to API services and router."""

    def __init__(
        self,
        catalog_dir: Optional[str] = None,
        fixtures_dir: str = FIXTURES_DIR,
        load_classifier: bool = True,
    ):
        register_mime_types()
        self.version = VERSION
        self.fixtures_dir = fixtures_dir
        self.storage_mgr = WindowsStorageManager(catalog_dir=catalog_dir)
        self.db_path = os.path.join(self.storage_mgr.catalog_dir, "localshelf_catalog.sqlite")
        self.thumb_dir = os.path.join(self.storage_mgr.catalog_dir, "thumbs")
        self.upload_dir = os.path.join(self.storage_mgr.catalog_dir, "uploads")
        self.subcache_dir = os.path.join(self.storage_mgr.catalog_dir, "subcache")
        self.backup_dir = os.path.join(self.storage_mgr.catalog_dir, "backups")

        self.catalog_db = CatalogDatabase(self.db_path)
        self.photo_engine = PhotoPairingEngine()
        self.media_parser = MediaParser()
        self.scanner = LibraryScanner(self.catalog_db, self.storage_mgr.catalog_dir, self.media_parser)
        self.transcoder = HardwareTranscoder(self.catalog_db, self.storage_mgr.catalog_dir)
        self.network_mgr = NetworkNodeManager(self.catalog_db)

        # Version-keyed hot caches for 70k+ photo responsiveness (<15ms queries)
        self.cache_lock = threading.Lock()
        self.facets_cache: Dict[str, Any] = {"key": None, "data": None}
        self.geo_cache: Dict[str, Any] = {"key": None, "data": None}
        self.timeline_cache: Dict[str, Any] = {"key": None, "data": None}

        self.classifier: Optional[BioCLIP2ONNXClassifier] = None
        self.classifier_error: Optional[str] = None
        self.classifier_lock = threading.Lock()

        if load_classifier:
            try:
                self.classifier = BioCLIP2ONNXClassifier()
                self.refresh_personal_prototypes()
            except Exception as exc:
                self.classifier_error = str(exc)
                logger.warning("BioCLIP 2 classifier failed to initialize: %s", exc)

        # Avoid circular import at module load time
        from api.bird_service import BirdBatch

        self.bird_batch = BirdBatch(self)

        try:
            self.fixture_photos = self.register_fixture_photos()
        except Exception as exc:
            self.fixture_photos = []
            logger.warning("Could not register bundled sample photos: %s", exc)

        self._httpd: Any = None
        self._shutdown_lock = threading.Lock()
        self._shut_down = False

    def refresh_personal_prototypes(self) -> int:
        if not self.classifier:
            return 0
        try:
            grouped = self.catalog_db.get_confirmed_species_embeddings()
            with self.classifier_lock:
                self.classifier.update_personal_prototypes(grouped)
            return self.classifier.personal_prototype_count
        except Exception as exc:
            logger.warning("Failed to refresh personal prototypes: %s", exc)
            return 0

    def invalidate_hot_caches(self) -> None:
        with self.cache_lock:
            self.facets_cache["key"] = None
            self.facets_cache["data"] = None
            self.geo_cache["key"] = None
            self.geo_cache["data"] = None
            self.timeline_cache["key"] = None
            self.timeline_cache["data"] = None

    def register_fixture_photos(self) -> List[Dict]:
        if not os.path.isdir(self.fixtures_dir):
            return []
        paths = [
            os.path.join(self.fixtures_dir, f)
            for f in sorted(os.listdir(self.fixtures_dir))
            if os.path.splitext(f)[1].lower() in IMAGE_EXTENSIONS | RAW_EXTENSIONS
        ]
        paths.sort(key=lambda p: (" " in os.path.basename(p) or "_thumb" in p or "_crop" in p, p))
        out = []
        for p in self.photo_engine.pair_directory_files(paths):
            primary = p["primaryPath"]
            asset_id = stable_id("sample_photo", primary)
            res = resource_id(primary)
            meta = p["metadata"]
            size_bytes = os.path.getsize(primary)
            self.catalog_db.insert_asset(asset_id, "photo", os.path.basename(primary), p["creationDate"], None)
            self.catalog_db.insert_resource(res, asset_id, primary, "primaryOriginal", size_bytes)
            out.append(
                {
                    "assetId": asset_id,
                    "title": os.path.splitext(os.path.basename(primary))[0],
                    "filename": os.path.basename(primary),
                    "folder": "Bundled samples",
                    "folderPath": self.fixtures_dir,
                    "camera": meta.get("cameraModel"),
                    "lens": meta.get("lensModel"),
                    "iso": meta.get("iso"),
                    "aperture": f"f/{meta['aperture']:.1f}" if meta.get("aperture") else None,
                    "shutter": meta.get("shutterSpeed"),
                    "focalLength": meta.get("focalLength"),
                    "width": meta.get("width"),
                    "height": meta.get("height"),
                    "sizeBytes": size_bytes,
                    "hasRaw": False,
                    "isBurstLead": bool(p.get("isBurstLead")),
                    "burstGroupId": None,
                    "takenAt": p["creationDate"],
                    "lat": meta.get("latitude"),
                    "lng": meta.get("longitude"),
                    "resourceId": res,
                    "url": media_url(res),
                    "thumbUrl": thumb_url(res, 480),
                    "isSample": True,
                }
            )
        return out

    def prewarm_caches(self) -> None:
        """Warms 70k+ photo payload, facets, and timeline hot caches in the background after boot."""
        from api.catalog_queries import get_facets, get_photo_timeline

        try:
            t0 = time.perf_counter()
            self.catalog_db.get_payloads_readonly("photo")
            get_facets(self)
            get_photo_timeline(self)
            print(f"Hot caches pre-warmed in {(time.perf_counter() - t0) * 1000:.0f} ms", flush=True)
        except Exception as exc:
            logger.warning("Background cache prewarm failed: %s", exc)

    def shutdown(self) -> None:
        """Gracefully stops background workers, active FFmpeg processes, and checkpoints SQLite (RES-01)."""
        with self._shutdown_lock:
            if self._shut_down:
                return
            self._shut_down = True

        try:
            self.bird_batch.cancel.set()
        except Exception as exc:
            logger.warning("Error cancelling bird batch on shutdown: %s", exc)

        transcoder_shutdown = getattr(self.transcoder, "shutdown", None)
        if callable(transcoder_shutdown):
            try:
                transcoder_shutdown()
            except Exception as exc:
                logger.warning("Error shutting down transcoder: %s", exc)

        db_close = getattr(self.catalog_db, "close", None)
        if callable(db_close):
            try:
                db_close()
            except Exception as exc:
                logger.warning("Error closing catalog database: %s", exc)
        else:
            try:
                with self.catalog_db.lock:
                    try:
                        self.catalog_db.conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
                    except Exception:
                        pass
                    self.catalog_db.conn.close()
            except Exception as exc:
                logger.warning("Error closing SQLite connection: %s", exc)

    def request_server_shutdown(self) -> None:
        """Schedules HTTP server shutdown + state cleanup on a background thread (used by /api/system/shutdown)."""
        def _do_stop():
            time.sleep(0.05)
            httpd = self._httpd
            if httpd is not None:
                try:
                    httpd.shutdown()
                except Exception as exc:
                    logger.warning("Error stopping HTTP server: %s", exc)
            self.shutdown()

        threading.Thread(target=_do_stop, daemon=True, name="localshelf-shutdown").start()
