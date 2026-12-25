#!/usr/bin/env python3
"""
Windows/backend/core/db/curation_repo.py

Universal asset curation (ratings, favorites, tags, notes, watched status),
macOS-compatible film_rating synchronization, and user collections/albums.
Implements atomic locked read-modify-write (RACE-01), single-transaction batch
curation (PERF-03), consistent explicit rating=0 resolution (BUG-16), and
version-keyed hot caching (CACHE-01 / CACHE-02).
"""

import json
import logging
import sqlite3
import time
from collections import defaultdict
from typing import Dict, List, Optional

logger = logging.getLogger(__name__)


class CurationRepoMixin:
    """Repository methods for asset_curation, film_rating sync, and collections."""

    def get_all_curations(self) -> Dict[str, Dict]:
        """Version-cached read-only map of asset_id -> curation dict."""
        with self.lock:
            ver = self._versions["curation"]
            cached = self._read_caches.get("curations")
            if cached is not None and cached[0] == ver:
                return cached[1]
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
            except Exception as exc:
                logger.warning("Malformed asset_curation.tags_json for %s: %s", r["asset_id"], exc)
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

        with self.lock:
            if self._versions["curation"] == ver:
                self._read_caches["curations"] = (ver, out)
        return out

    def _get_curation_locked(self, asset_id: str) -> Dict:
        """Internal locked reader; caller MUST hold self.lock."""
        row = self.conn.execute("SELECT * FROM asset_curation WHERE asset_id = ?;", (asset_id,)).fetchone()
        fr = self.conn.execute("SELECT user_rating FROM film_rating WHERE asset_id = ?;", (asset_id,)).fetchone()
        if row:
            try:
                tags = json.loads(row["tags_json"] or "[]")
            except Exception as exc:
                logger.warning("Malformed asset_curation.tags_json for %s: %s", asset_id, exc)
                tags = []
            # Respect explicit rating=0 rather than falling back via `or` to stale film_rating (BUG-16)
            rating = int(row["rating"]) if row["rating"] is not None else (int(fr["user_rating"]) if fr else 0)
            return {
                "assetId": asset_id,
                "rating": rating,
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

    def get_curation(self, asset_id: str) -> Dict:
        with self.lock:
            return self._get_curation_locked(asset_id)

    def _write_curation_locked(
        self,
        asset_id: str,
        rating: Optional[int],
        favorite: Optional[bool],
        tags: Optional[List[str]],
        notes: Optional[str],
        watched: Optional[bool],
        now: float,
    ) -> Dict:
        """Atomic locked read-modify-write helper; caller MUST hold self.lock & transaction."""
        cur = self._get_curation_locked(asset_id)
        if rating is not None:
            cur["rating"] = max(0, min(5, int(rating)))
        if favorite is not None:
            cur["favorite"] = bool(favorite)
        if tags is not None:
            cleaned: List[str] = []
            for t in tags:
                s = str(t).strip()
                if s and s not in cleaned:
                    cleaned.append(s)
            cur["tags"] = cleaned[:30]
        if notes is not None:
            cur["notes"] = str(notes)[:2000]
        if watched is not None:
            cur["watched"] = bool(watched)

        self.conn.execute("""
            INSERT OR REPLACE INTO asset_curation (asset_id, rating, favorite, tags_json, notes, watched, updated_date)
            VALUES (?, ?, ?, ?, ?, ?, ?);
        """, (
            asset_id, cur["rating"], int(cur["favorite"]),
            json.dumps(cur["tags"], ensure_ascii=False),
            cur["notes"], int(cur["watched"]), now,
        ))
        if rating is not None:
            if cur["rating"] > 0:
                self.conn.execute(
                    "INSERT OR REPLACE INTO film_rating (asset_id, user_rating, updated_date) VALUES (?, ?, ?);",
                    (asset_id, cur["rating"], now),
                )
            else:
                self.conn.execute("DELETE FROM film_rating WHERE asset_id = ?;", (asset_id,))
        return cur

    def set_curation(
        self,
        asset_id: str,
        rating: Optional[int] = None,
        favorite: Optional[bool] = None,
        tags: Optional[List[str]] = None,
        notes: Optional[str] = None,
        watched: Optional[bool] = None,
    ) -> Dict:
        """Atomically updates curation fields for a single asset under self.lock (RACE-01)."""
        now = time.time()
        with self.lock, self.conn:
            cur = self._write_curation_locked(asset_id, rating, favorite, tags, notes, watched, now)
        self._bump("curation")
        return cur

    # ------------------------------------------------------------------
    # Collections
    # ------------------------------------------------------------------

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
        clean_name = name.strip()
        clean_desc = description.strip()
        with self.lock, self.conn:
            existing = self.conn.execute(
                "SELECT created_date FROM collection WHERE id = ?;",
                (col_id,),
            ).fetchone()
            created = existing["created_date"] if existing else now
            self.conn.execute(
                "INSERT OR REPLACE INTO collection (id, name, description, color, created_date, updated_date) VALUES (?, ?, ?, ?, ?, ?);",
                (col_id, clean_name, clean_desc, color, created, now),
            )
            cnt_row = self.conn.execute(
                "SELECT COUNT(*) AS n FROM collection_item WHERE collection_id = ?;",
                (col_id,),
            ).fetchone()
            item_count = int(cnt_row["n"] or 0) if cnt_row else 0
        self._bump("collection")
        return {
            "id": col_id,
            "name": clean_name,
            "description": clean_desc,
            "color": color,
            "itemCount": item_count,
        }

    def delete_collection(self, col_id: str) -> None:
        with self.lock, self.conn:
            self.conn.execute("DELETE FROM collection_item WHERE collection_id = ?;", (col_id,))
            self.conn.execute("DELETE FROM collection WHERE id = ?;", (col_id,))
        self._bump("collection")

    def modify_collection_item(self, col_id: str, asset_id: str, add: bool = True) -> None:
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
            rows = self.conn.execute(
                "SELECT asset_id FROM collection_item WHERE collection_id = ?;",
                (col_id,),
            ).fetchall()
        return {r["asset_id"] for r in rows}

    def get_all_collection_memberships(self) -> Dict[str, List[str]]:
        """Version-cached read-only map of asset_id -> list[collection_id]."""
        with self.lock:
            ver = self._versions["collection"]
            cached = self._read_caches.get("memberships")
            if cached is not None and cached[0] == ver:
                return cached[1]
            rows = self.conn.execute("SELECT asset_id, collection_id FROM collection_item;").fetchall()
        out: Dict[str, List[str]] = defaultdict(list)
        for r in rows:
            out[r["asset_id"]].append(r["collection_id"])
        result = dict(out)
        with self.lock:
            if self._versions["collection"] == ver:
                self._read_caches["memberships"] = (ver, result)
        return result

    def batch_curate(
        self,
        asset_ids: List[str],
        rating: Optional[int] = None,
        favorite: Optional[bool] = None,
        add_tags: Optional[List[str]] = None,
        collection_id: Optional[str] = None,
    ) -> int:
        """Applies batch curation & collection membership in ONE atomic SQLite transaction (PERF-03)."""
        clean_add_tags = [str(t).strip() for t in (add_tags or []) if str(t).strip()]
        touch_curation = rating is not None or favorite is not None or bool(clean_add_tags)
        touch_collection = bool(collection_id)
        now = time.time()
        count = 0

        with self.lock, self.conn:
            for aid in asset_ids:
                if not aid:
                    continue
                if touch_curation:
                    merged_tags = None
                    if clean_add_tags:
                        existing = self._get_curation_locked(aid)
                        merged_tags = list(dict.fromkeys((existing.get("tags") or []) + clean_add_tags))
                    self._write_curation_locked(
                        aid,
                        rating=rating,
                        favorite=favorite,
                        tags=merged_tags,
                        notes=None,
                        watched=None,
                        now=now,
                    )
                if touch_collection:
                    self.conn.execute(
                        "INSERT OR REPLACE INTO collection_item (collection_id, asset_id, added_date) VALUES (?, ?, ?);",
                        (collection_id, aid, now),
                    )
                count += 1
            if touch_collection and count > 0:
                self.conn.execute("UPDATE collection SET updated_date = ? WHERE id = ?;", (now, collection_id))

        bumps = []
        if touch_curation and count > 0:
            bumps.append("curation")
        if touch_collection and count > 0:
            bumps.append("collection")
        if bumps:
            self._bump(*bumps)
        return count
