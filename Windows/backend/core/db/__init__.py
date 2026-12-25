#!/usr/bin/env python3
"""
Windows/backend/core/db/__init__.py

Composes CatalogDatabase from focused, single-responsibility repository mixins.
"""

import os
import sqlite3
import threading
from typing import Any, Dict, List, Tuple

from core.db.backup_health_repo import BackupHealthRepoMixin
from core.db.bird_repo import BirdRepoMixin
from core.db.curation_repo import CurationRepoMixin
from core.db.library_repo import LibraryRepoMixin
from core.db.media_ops_repo import MediaOpsRepoMixin
from core.db.schema import SchemaMixin


class CatalogDatabase(
    SchemaMixin,
    LibraryRepoMixin,
    BirdRepoMixin,
    CurationRepoMixin,
    MediaOpsRepoMixin,
    BackupHealthRepoMixin,
):
    """Thread-safe SQLite Catalog Database with WAL mode, CJK FTS5, and versioned hot caches."""

    def __init__(self, db_path: str):
        self.db_path = db_path
        os.makedirs(os.path.dirname(os.path.abspath(db_path)), exist_ok=True)
        self.conn = sqlite3.connect(self.db_path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.lock = threading.RLock()
        self._closed = False
        self._payload_cache: Dict[str, Tuple[List[Dict], int]] = {}
        self._versions: Dict[str, int] = {
            "payload": 1,
            "bird": 1,
            "curation": 1,
            "collection": 1,
            "playback": 1,
            "roots": 1,
        }
        self._read_caches: Dict[str, Tuple[Any, Any]] = {}
        self._init_pragmas_and_schema()


__all__ = ["CatalogDatabase"]
