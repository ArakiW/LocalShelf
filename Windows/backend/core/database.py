#!/usr/bin/env python3
"""
Windows/backend/core/database.py

Backward-compatible facade for LocalShelf Windows SQLite CatalogDatabase.
Maintains 100% schema & API compatibility with macOS localshelf_catalog.sqlite and
existing Windows catalogs while delegating implementation to modular `core.db.*` repos:
  * core.db.schema              - PRAGMAs (WAL, busy_timeout), DDL, migrations, close()
  * core.db.library_repo        - roots, scanned payloads, zero-copy cache, CJK FTS5
  * core.db.bird_repo           - bird observations, Life List, summary, 768D embeddings
  * core.db.curation_repo       - atomic ratings/favorites/tags/notes & collections
  * core.db.media_ops_repo      - playback state, ffprobe cache, network nodes, transcode jobs, dHash
  * core.db.backup_health_repo  - online SQLite backup/restore, health analytics, duplicate finder
"""

from core.db import CatalogDatabase

__all__ = ["CatalogDatabase"]
