#!/usr/bin/env python3
"""
Windows/backend/core/network_nodes.py

Real Private Cloud, Immich, WebDAV, fnOS & SMB/UNC Network Node Manager for LocalShelf Windows.
Zero external networking dependencies (uses Python stdlib urllib.request).
Strictly read-only (ADR-001).
"""

import base64
import os
import json
import time
import uuid
import urllib.request
import urllib.error
from typing import Dict, List


class NetworkNodeManager:
    def __init__(self, db):
        self.db = db

    def list_nodes(self) -> List[Dict]:
        return self.db.list_network_nodes()

    def save_node(self, payload: Dict) -> Dict:
        node_id = (payload.get("id") or "").strip() or f"node_{uuid.uuid4().hex[:10]}"
        node_type = (payload.get("type") or "immich").strip().lower()
        name = (payload.get("name") or "").strip()
        url = (payload.get("url") or "").strip()
        if not name or not url:
            raise ValueError("name and url are required")
        api_key = (payload.get("apiKey") or "").strip()
        username = (payload.get("username") or "").strip()
        self.db.upsert_network_node(node_id, node_type, name, url, api_key=api_key, username=username, read_only=True)
        nodes = self.db.list_network_nodes()
        return next((n for n in nodes if n["id"] == node_id), {"id": node_id, "name": name, "url": url})

    def delete_node(self, node_id: str):
        self.db.delete_network_node(node_id)

    @staticmethod
    def _http_json(url: str, headers: Dict[str, str], timeout: float = 5.0):
        req = urllib.request.Request(url, headers=headers, method="GET")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            return resp.status, json.loads(body) if body.strip().startswith(("{", "[")) else {"raw": body[:200]}

    def test_node_config(self, node_type: str, url: str, api_key: str = "", username: str = "") -> Dict:
        started = time.time()
        node_type = (node_type or "").lower()
        url = (url or "").strip()

        if node_type == "smb" or url.startswith("\\\\") or (len(url) >= 2 and url[1] == ":"):
            try:
                if os.path.isdir(url):
                    entries = 0
                    with os.scandir(url) as it:
                        for _ in it:
                            entries += 1
                            if entries >= 5000:
                                break
                    ms = int((time.time() - started) * 1000)
                    return {
                        "ok": True,
                        "status": "ONLINE",
                        "latencyMs": ms,
                        "message": f"SMB/Share reachable ({entries} top-level items)",
                        "info": {"topLevelItems": entries, "assets": entries, "canMountRoot": True},
                    }
                ms = int((time.time() - started) * 1000)
                return {
                    "ok": False,
                    "status": "OFFLINE",
                    "latencyMs": ms,
                    "message": f"Path not accessible: {url}",
                    "info": {"error": "Directory not reachable"},
                }
            except OSError as e:
                ms = int((time.time() - started) * 1000)
                return {"ok": False, "status": "OFFLINE", "latencyMs": ms, "message": str(e), "info": {"error": str(e)}}

        if not url.startswith(("http://", "https://")):
            return {"ok": False, "status": "OFFLINE", "latencyMs": 0, "message": "URL must start with http://, https://, or \\\\server\\share", "info": {}}

        base = url.rstrip("/")
        headers = {"User-Agent": "LocalShelf-Windows/1.4"}
        if node_type == "immich":
            if api_key:
                headers["x-api-key"] = api_key
                headers["Accept"] = "application/json"
        else:
            if username:
                token = base64.b64encode(f"{username}:{api_key}".encode("utf-8")).decode("ascii")
                headers["Authorization"] = f"Basic {token}"
            elif api_key:
                headers["x-api-key"] = api_key
                headers["Accept"] = "application/json"

        if node_type == "immich":
            try:
                ping_ok = False
                version = None
                for ep in ("/api/server/ping", "/api/server-info/ping"):
                    try:
                        code, data = self._http_json(base + ep, headers)
                        if code == 200:
                            ping_ok = True
                            break
                    except Exception:
                        continue
                if not ping_ok:
                    raise RuntimeError("Immich ping endpoint did not respond")

                info: Dict = {"assets": 0}
                for ep in ("/api/server/version", "/api/server-info/version"):
                    try:
                        _, vdata = self._http_json(base + ep, headers)
                        if isinstance(vdata, dict) and "major" in vdata:
                            version = f"{vdata.get('major')}.{vdata.get('minor')}.{vdata.get('patch')}"
                            info["version"] = version
                            break
                    except Exception:
                        pass

                if api_key:
                    for ep in ("/api/server/statistics", "/api/server-info/statistics"):
                        try:
                            _, sdata = self._http_json(base + ep, headers)
                            if isinstance(sdata, dict):
                                photos = int(sdata.get("photos") or 0)
                                videos = int(sdata.get("videos") or 0)
                                info["photos"] = photos
                                info["videos"] = videos
                                info["assets"] = photos + videos
                                info["usageBytes"] = int(sdata.get("usage") or 0)
                                break
                        except Exception:
                            pass

                ms = int((time.time() - started) * 1000)
                status = "SYNCED" if api_key and info.get("assets") else "ONLINE"
                msg = f"Immich {version or ''} reachable ({ms} ms)"
                if info.get("assets"):
                    msg += f" • {info['photos']} photos, {info['videos']} videos"
                return {"ok": True, "status": status, "latencyMs": ms, "message": msg.strip(), "info": info}
            except Exception as e:
                ms = int((time.time() - started) * 1000)
                return {"ok": False, "status": "OFFLINE", "latencyMs": ms, "message": str(e), "info": {"error": str(e)}}

        # Generic HTTP / WebDAV / fnOS / Jellyfin probe
        try:
            method = "OPTIONS" if node_type == "webdav" else "HEAD"
            req = urllib.request.Request(base, headers=headers, method=method)
            try:
                with urllib.request.urlopen(req, timeout=5.0) as resp:
                    code = resp.status
                    srv = resp.headers.get("Server") or ""
            except urllib.error.HTTPError as he:
                # 401/403/405 still proves server is alive and reachable
                if he.code in (401, 403, 405):
                    code = he.code
                    srv = he.headers.get("Server") or ""
                else:
                    raise
            ms = int((time.time() - started) * 1000)
            return {
                "ok": True,
                "status": "ONLINE",
                "latencyMs": ms,
                "message": f"HTTP {code} reachable ({ms} ms)" + (f" • {srv}" if srv else ""),
                "info": {"httpStatus": code, "server": srv},
            }
        except Exception as e:
            ms = int((time.time() - started) * 1000)
            return {"ok": False, "status": "OFFLINE", "latencyMs": ms, "message": str(e), "info": {"error": str(e)}}

    def test_saved_node(self, node_id: str) -> Dict:
        node = self.db.get_network_node_secret(node_id)
        if not node:
            raise KeyError("Unknown network node")
        res = self.test_node_config(
            node["node_type"],
            node["url"],
            node.get("api_key") or "",
            username=node.get("username") or "",
        )
        self.db.update_network_node_status(node_id, res["status"], res["latencyMs"], res.get("info") or {})
        return {"id": node_id, **res}
