#!/usr/bin/env python3
"""
Windows/backend/core/db/media_ops_repo.py

Playback resume state (version-cached), ffprobe metadata cache,
network nodes (Immich/SMB/WebDAV/fnOS), FFmpeg transcode jobs, and perceptual dHash cache.
"""

import json
import logging
import time
from typing import Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)


class MediaOpsRepoMixin:
    """Repository methods for playback_state, probe cache, network nodes, transcode jobs, and photo_dhash."""

    # ------------------------------------------------------------------
    # Playback State & Probe Cache
    # ------------------------------------------------------------------

    def update_playback_state(
        self,
        resource_id: str,
        asset_id: str,
        resume_time: float,
        audio_idx: int = 0,
        sub_idx: int = 0,
        timestamp: float = 0.0,
    ) -> None:
        with self.lock, self.conn:
            self.conn.execute("""
                INSERT OR REPLACE INTO playback_state
                (resource_id, asset_id, resume_time_seconds, selected_audio_track, selected_subtitle_track, updated_date)
                VALUES (?, ?, ?, ?, ?, ?);
            """, (resource_id, asset_id, resume_time, audio_idx, sub_idx, timestamp or time.time()))
        self._bump("playback")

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
        """Version-cached map of resource_id -> resume_time_seconds."""
        with self.lock:
            ver = self._versions["playback"]
            cached = self._read_caches.get("playback")
            if cached is not None and cached[0] == ver:
                return cached[1]
            rows = self.conn.execute("SELECT resource_id, resume_time_seconds FROM playback_state;").fetchall()
        out = {r["resource_id"]: float(r["resume_time_seconds"] or 0.0) for r in rows}
        with self.lock:
            if self._versions["playback"] == ver:
                self._read_caches["playback"] = (ver, out)
        return out

    def get_probe_cache(self, resource_id: str, mtime: float, size: int) -> Optional[Dict]:
        with self.lock:
            row = self.conn.execute("SELECT * FROM media_probe_cache WHERE resource_id = ?;", (resource_id,)).fetchone()
        if row and row["mtime"] == mtime and row["size"] == size:
            try:
                return json.loads(row["probe_json"])
            except Exception as exc:
                logger.warning("Malformed media_probe_cache.probe_json for %s: %s", resource_id, exc)
                return None
        return None

    def set_probe_cache(self, resource_id: str, mtime: float, size: int, probe_data: Dict) -> None:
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
                except Exception as exc:
                    logger.warning("Malformed network_node.last_info_json for %s: %s", r["id"], exc)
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

    def upsert_network_node(
        self,
        node_id: str,
        node_type: str,
        name: str,
        url: str,
        api_key: str = "",
        username: str = "",
        read_only: bool = True,
    ) -> Dict:
        now = time.time()
        with self.lock, self.conn:
            existing = self.conn.execute(
                "SELECT api_key, created_date, status, last_checked, last_latency_ms, last_info_json FROM network_node WHERE id = ?;",
                (node_id,),
            ).fetchone()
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
            """, (
                node_id, node_type, name, url, keep_key, username, int(read_only),
                status, last_checked, last_latency, last_info, created,
            ))
        return self.get_network_node_secret(node_id) or {}

    def update_network_node_status(
        self,
        node_id: str,
        status: str,
        latency_ms: Optional[int],
        info: Dict,
    ) -> None:
        with self.lock, self.conn:
            self.conn.execute(
                "UPDATE network_node SET status = ?, last_checked = ?, last_latency_ms = ?, last_info_json = ? WHERE id = ?;",
                (status, time.time(), latency_ms, json.dumps(info, ensure_ascii=False), node_id),
            )

    def delete_network_node(self, node_id: str) -> None:
        with self.lock, self.conn:
            self.conn.execute("DELETE FROM network_node WHERE id = ?;", (node_id,))

    def list_transcode_jobs(self, limit: int = 50) -> List[Dict]:
        with self.lock:
            rows = self.conn.execute(
                "SELECT * FROM transcode_job ORDER BY created_date DESC LIMIT ?;",
                (limit,),
            ).fetchall()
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

    def upsert_transcode_job(self, job: Dict) -> None:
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

    def delete_transcode_job(self, job_id: str) -> None:
        with self.lock, self.conn:
            self.conn.execute("DELETE FROM transcode_job WHERE id = ?;", (job_id,))

    # ------------------------------------------------------------------
    # Perceptual dHash Cache
    # ------------------------------------------------------------------

    def get_photo_dhashes(self) -> Dict[str, Tuple[float, int, float]]:
        with self.lock:
            rows = self.conn.execute("SELECT asset_id, mtime, dhash_int, sharpness FROM photo_dhash;").fetchall()
        return {
            r["asset_id"]: (float(r["mtime"] or 0.0), int(r["dhash_int"]), float(r["sharpness"] or 0.0))
            for r in rows
        }

    def upsert_photo_dhashes(self, entries: List[Tuple[str, str, float, int, float]]) -> None:
        if not entries:
            return
        now = time.time()
        with self.lock, self.conn:
            self.conn.executemany(
                "INSERT OR REPLACE INTO photo_dhash (asset_id, resource_id, mtime, dhash_int, sharpness, updated_date) VALUES (?, ?, ?, ?, ?, ?);",
                [(aid, rid, mt, dh, sh, now) for (aid, rid, mt, dh, sh) in entries],
            )
