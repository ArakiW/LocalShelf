#!/usr/bin/env python3
"""
Windows/backend/api/router.py

HTTP request handler & route dispatcher for LocalShelf Windows (v1.4.0).
Binds to an `AppState` instance via `make_handler(state)` for zero global coupling
while remaining 100% compatible with `ThreadingHTTPServer` and `test_localshelf.py`.
"""

import json
import logging
import os
import sys
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler
from typing import Dict, Type

from api.bird_service import (
    export_birds_birdreport_csv,
    export_birds_csv,
    export_birds_ebird_csv,
    handle_analyze_bird,
    handle_analyze_bird_burst,
    handle_confirm_bird,
    handle_delete_bird_observation,
)
from api.catalog_queries import (
    build_library,
    get_anime_slice,
    get_facets,
    get_music_slice,
    get_photo_timeline,
    get_photos_on_this_day,
    get_quotes_slice,
    query_albums_paginated,
    query_films_paginated,
    query_photos_paginated,
    query_series_paginated,
    search_everything,
)
from api.geo_service import export_map_track, query_map_points
from api.http_utils import (
    APIError,
    BadRequestError,
    ConflictError,
    ForbiddenError,
    NotFoundError,
    ServiceUnavailableError,
    UnprocessableError,
    is_host_allowed,
    is_origin_allowed,
    parse_body_float,
    parse_body_int,
    parse_float_param,
    parse_int_param,
    read_json_body,
    send_cors_headers,
    send_file,
    send_json,
    send_text,
)
from api.media_system_service import (
    add_root,
    discover_external_players,
    enqueue_transcode,
    export_collection,
    parse_vtt_cues,
    subtitles_to_vtt,
    system_open,
    system_reveal,
)
from api.state import AppState
from core.library_scanner import (
    extract_embedded_subtitle_vtt,
    make_thumbnail,
    open_image_any,
    probe_media_file,
    stable_id,
    thumb_url,
)
from core.visual_dedup import find_visual_similar_photos
from models.bioclip2_onnx import TAXONOMY_BY_SCI, estimate_sharpness, search_taxonomy

logger = logging.getLogger("localshelf.router")


class LocalShelfAPIHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    state: AppState  # Bound on subclass by make_handler(state)

    def log_message(self, fmt, *args):
        if os.environ.get("LOCALSHELF_HTTP_LOG"):
            super().log_message(fmt, *args)

    def _check_security(self) -> bool:
        """Enforces loopback Host header (DNS rebinding guard) and strict Origin policy (SEC-02)."""
        if not is_host_allowed(self.headers.get("Host")):
            send_json(self, {"error": "Host header not allowed"}, status=403, origin_ok=False)
            return False
        origin = self.headers.get("Origin")
        ok = is_origin_allowed(
            origin,
            method=self.command,
            user_agent=self.headers.get("User-Agent", ""),
            access_control_method=self.headers.get("Access-Control-Request-Method", ""),
        )
        if not ok:
            send_json(self, {"error": "Origin not allowed"}, status=403, origin_ok=False)
            return False
        return True

    def do_OPTIONS(self):
        host_ok = is_host_allowed(self.headers.get("Host"))
        origin_ok = is_origin_allowed(
            self.headers.get("Origin"),
            method="OPTIONS",
            user_agent=self.headers.get("User-Agent", ""),
            access_control_method=self.headers.get("Access-Control-Request-Method", ""),
        )
        allowed = host_ok and origin_ok
        self.send_response(204 if allowed else 403)
        send_cors_headers(self, origin_ok=allowed)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_HEAD(self):
        self.do_GET()

    def _run_guarded(self, fn):
        try:
            fn()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        except APIError as err:
            send_json(self, {"error": str(err)}, status=err.status_code)
        except PermissionError as err:
            send_json(self, {"error": str(err)}, status=403)
        except Exception as exc:
            logger.exception("Unhandled error in %s %s", self.command, self.path)
            send_json(self, {"error": str(exc)}, status=500)

    # ------------------------------------------------------------------
    # GET / HEAD
    # ------------------------------------------------------------------

    def do_GET(self):
        if not self._check_security():
            return
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)
        qdict = {k: v[0] for k, v in query.items() if v}
        self._run_guarded(lambda: self._dispatch_get(path, qdict))

    def _dispatch_get(self, path: str, qdict: Dict[str, str]) -> None:
        st = self.state
        db = st.catalog_db
        q1 = lambda k, d="": qdict.get(k, d)

        if path == "/api/status":
            caps = st.transcoder.get_capabilities()
            # PERF-01: fast SQL/cached summary instead of 50k-row checklist aggregation on every poll
            summary_fn = getattr(db, "get_bird_summary", None)
            if callable(summary_fn):
                bird_summary = summary_fn()
            else:
                bird_summary = db.get_bird_checklist(TAXONOMY_BY_SCI)
            send_json(
                self,
                {
                    "status": "ONLINE",
                    "version": st.version,
                    "platform": sys.platform,
                    "provider": st.classifier.active_provider if st.classifier else "UNAVAILABLE",
                    "classifierError": st.classifier_error,
                    "candidateVocabularySize": len(st.classifier.ordered_taxa) if st.classifier else 0,
                    "presenceGateCosine": st.classifier.PRESENCE_GATE_COSINE if st.classifier else None,
                    "birdDetectorMode": st.classifier.detector_mode if st.classifier else None,
                    "hasExternalDetector": bool(st.classifier.has_external_detector) if st.classifier else False,
                    "catalogDir": st.storage_mgr.catalog_dir,
                    "scan": st.scanner.get_status(),
                    "roots": len(db.list_roots()),
                    "ffmpegAvailable": caps["ffmpegAvailable"],
                    "gpuTranscodeBackend": caps["gpuBackend"],
                    "birdSummary": {
                        "totalObservations": bird_summary["totalObservations"],
                        "confirmedObservations": bird_summary["confirmedObservations"],
                        "uniqueSpecies": bird_summary["uniqueSpecies"],
                        "personalPrototypeSpecies": st.classifier.personal_prototype_count if st.classifier else 0,
                    },
                },
            )
            return

        if path == "/api/drives":
            send_json(self, st.storage_mgr.get_available_drives())
        elif path == "/api/library":
            send_json(self, build_library(st))
        elif path == "/api/facets":
            send_json(self, get_facets(st))
        elif path == "/api/map/points":
            send_json(self, query_map_points(st, qdict))
        elif path == "/api/map/export":
            fmt = q1("format", "gpx").lower()
            if fmt == "kml":
                send_text(
                    self,
                    export_map_track(st, qdict, "kml"),
                    "application/vnd.google-earth.kml+xml; charset=utf-8",
                    filename="localshelf_footprints.kml",
                )
            else:
                send_text(
                    self,
                    export_map_track(st, qdict, "gpx"),
                    "application/gpx+xml; charset=utf-8",
                    filename="localshelf_footprints.gpx",
                )
        elif path == "/api/photos":
            send_json(self, query_photos_paginated(st, qdict))
        elif path == "/api/photos/timeline":
            send_json(self, get_photo_timeline(st))
        elif path == "/api/photos/on-this-day":
            send_json(self, get_photos_on_this_day(st, qdict))
        elif path == "/api/films":
            send_json(self, query_films_paginated(st, qdict))
        elif path == "/api/series":
            send_json(self, query_series_paginated(st, qdict))
        elif path == "/api/albums":
            send_json(self, query_albums_paginated(st, qdict))
        elif path == "/api/music":
            send_json(self, get_music_slice(st))
        elif path == "/api/quotes":
            send_json(self, get_quotes_slice(st))
        elif path == "/api/anime":
            send_json(self, get_anime_slice(st))
        elif path == "/api/collections":
            send_json(self, db.list_collections())
        elif path == "/api/library/health":
            send_json(self, db.get_library_health(st.thumb_dir))
        elif path == "/api/library/duplicates":
            limit = parse_int_param(qdict, "limit", 60, min_val=1, max_val=200)
            send_json(self, db.find_duplicate_files(limit=limit))
        elif path == "/api/library/similar-photos":
            photos_ro, _ = db.get_payloads_readonly("photo")
            pool = photos_ro if photos_ro else st.fixture_photos
            res = find_visual_similar_photos(
                db,
                pool,
                st.thumb_dir,
                open_image_any,
                estimate_sharpness,
                thumb_url,
                max_hamming=parse_int_param(qdict, "maxHamming", 6, min_val=1, max_val=14),
                max_scan=parse_int_param(qdict, "maxScan", 500, min_val=20, max_val=2000),
                folder_filter=q1("folder"),
                limit_groups=parse_int_param(qdict, "limit", 40, min_val=5, max_val=100),
            )
            send_json(self, res)
        elif path == "/api/catalog/backups":
            send_json(self, db.list_backups(st.backup_dir))
        elif path == "/api/system/players":
            send_json(self, discover_external_players())
        elif path == "/api/transcode/capabilities":
            send_json(self, st.transcoder.get_capabilities())
        elif path == "/api/transcode/presets":
            send_json(self, st.transcoder.get_presets())
        elif path == "/api/transcode/jobs":
            send_json(self, st.transcoder.list_jobs())
        elif path == "/api/network":
            send_json(self, st.network_mgr.list_nodes())
        elif path == "/api/roots":
            send_json(self, db.list_roots())
        elif path == "/api/scan/status":
            send_json(self, st.scanner.get_status())
        elif path == "/api/search":
            limit = parse_int_param(qdict, "limit", 50, min_val=1, max_val=200)
            send_json(self, search_everything(st, q1("q"), kind_filter=q1("kind"), limit=limit))
        elif path == "/api/birds/taxonomy":
            limit = parse_int_param(qdict, "limit", 325, min_val=1, max_val=1000)
            send_json(self, search_taxonomy(q1("q"), q1("family"), q1("protection"), limit=limit))
        elif path == "/api/birds/similar":
            aid = q1("assetId")
            if not aid:
                raise BadRequestError("assetId is required")
            limit = parse_int_param(qdict, "limit", 12, min_val=1, max_val=40)
            hits = db.find_similar_birds(aid, limit=limit)
            for h in hits:
                tax = TAXONOMY_BY_SCI.get(h.get("scientificName") or "", {})
                h["commonNameZH"] = tax.get("commonNameZH") or h.get("scientificName")
                h["commonNameEN"] = tax.get("commonNameEN") or ""
                h["familyZH"] = tax.get("familyZH") or ""
                h["protectionLevel"] = tax.get("protectionLevel")
                h["protectionZH"] = tax.get("protectionZH")
                h["thumbUrl"] = thumb_url(h["resourceId"], 240) if h.get("resourceId") else None
            send_json(self, hits)
        elif path == "/api/photos/sharpness":
            res = db.get_resource(q1("id"))
            if not res:
                raise NotFoundError("Unknown resource")
            img = open_image_any(res["file_path"], max_size=1080)
            if img is None:
                raise UnprocessableError("Unreadable image")
            send_json(self, {"resourceId": res["id"], "sharpnessScore": estimate_sharpness(img)})
        elif path == "/api/birds/batch":
            send_json(self, st.bird_batch.status())
        elif path == "/api/birds/batch/preview":
            send_json(
                self,
                st.bird_batch.preview(
                    reanalyze=q1("reanalyze") == "true",
                    root_id=q1("rootId") or None,
                    folder=q1("folder") or None,
                    camera=q1("camera") or None,
                    lens=q1("lens") or None,
                    year=q1("year") or None,
                    min_focal=parse_float_param(qdict, "minFocalLength", 0.0, min_val=0.0),
                ),
            )
        elif path == "/api/birds/checklist":
            cl = db.get_bird_checklist(TAXONOMY_BY_SCI)
            for sp in cl["species"]:
                tax = TAXONOMY_BY_SCI.get(sp["scientificName"], {})
                sp["protectionLevel"] = tax.get("protectionLevel", "LC")
                sp["protectionZH"] = tax.get("protectionZH", "")
                sp["guildZH"] = tax.get("guildZH", "")
                sp["thumbUrl"] = thumb_url(sp["sampleResourceId"], 320) if sp.get("sampleResourceId") else None
            send_json(self, cl)
        elif path == "/api/birds/export":
            fmt = q1("format", "csv").lower()
            if fmt == "json":
                obs = db.list_bird_observations(limit=50000)
                send_text(
                    self,
                    json.dumps(
                        {"exportedAt": time.time(), "count": len(obs), "observations": obs},
                        ensure_ascii=False,
                        indent=2,
                    ),
                    "application/json; charset=utf-8",
                    filename="localshelf_bird_observations.json",
                )
            elif fmt == "ebird":
                send_text(
                    self,
                    export_birds_ebird_csv(st),
                    "text/csv; charset=utf-8",
                    filename="localshelf_ebird_checklist.csv",
                )
            elif fmt == "birdreport":
                send_text(
                    self,
                    export_birds_birdreport_csv(st),
                    "text/csv; charset=utf-8",
                    filename="localshelf_birdreport_cn.csv",
                )
            else:
                send_text(
                    self,
                    export_birds_csv(st),
                    "text/csv; charset=utf-8",
                    filename="localshelf_bird_observations.csv",
                )
        elif path == "/api/birds/observations":
            obs = db.list_bird_observations(
                limit=parse_int_param(qdict, "limit", 300, min_val=1, max_val=2000),
                species=q1("species") or None,
                family=q1("family") or None,
                confirmed_only=q1("confirmedOnly") == "true",
                search=q1("q") or None,
            )
            for o in obs:
                o["thumbUrl"] = thumb_url(o["resourceId"], 160) if o["resourceId"] else None
            send_json(self, obs)
        elif path == "/api/media":
            res = db.get_resource(q1("id"))
            if not res:
                raise NotFoundError("Unknown resource")
            send_file(self, res["file_path"])
        elif path == "/api/media/probe":
            res = db.get_resource(q1("id"))
            if not res:
                raise NotFoundError("Unknown resource")
            fpath = res["file_path"]
            if not os.path.isfile(fpath):
                raise NotFoundError("File not reachable")
            fstat = os.stat(fpath)
            cached = db.get_probe_cache(res["id"], fstat.st_mtime, fstat.st_size)
            if cached is None:
                cached = probe_media_file(fpath)
                if cached is None:
                    raise UnprocessableError("ffprobe unavailable or unreadable media")
                db.set_probe_cache(res["id"], fstat.st_mtime, fstat.st_size, cached)
            send_json(self, cached)
        elif path == "/api/thumb":
            res = db.get_resource(q1("id"))
            if not res:
                raise NotFoundError("Unknown resource")
            size = parse_int_param(qdict, "size", 480, min_val=64, max_val=1080)
            cached = make_thumbnail(res["file_path"], st.thumb_dir, res["id"], size)
            if not cached:
                raise NotFoundError("No preview available")
            send_file(self, cached, "image/jpeg", cache=True)
        elif path == "/api/subtitles.vtt":
            res = db.get_resource(q1("id"))
            if not res or res["role"] != "subtitle":
                raise NotFoundError("Unknown subtitle")
            send_text(self, subtitles_to_vtt(st, res["file_path"]), "text/vtt; charset=utf-8")
        elif path == "/api/subtitles/embedded.vtt":
            res = db.get_resource(q1("id"))
            if not res:
                raise NotFoundError("Unknown video resource")
            stream_idx = parse_int_param(qdict, "stream", 0, min_val=0)
            vtt = extract_embedded_subtitle_vtt(res["file_path"], stream_idx, st.subcache_dir, res["id"])
            if not vtt:
                raise UnprocessableError("Embedded text subtitle unavailable or image-based PGS/VOBSUB")
            send_text(self, vtt, "text/vtt; charset=utf-8")
        elif path == "/api/playback/state":
            state = db.get_playback_state(q1("resource_id")) or {"resumeTimeSeconds": 0.0}
            send_json(self, state)
        else:
            raise NotFoundError("Endpoint not found")

    # ------------------------------------------------------------------
    # POST
    # ------------------------------------------------------------------

    def do_POST(self):
        if not self._check_security():
            return
        path = urllib.parse.urlparse(self.path).path
        self._run_guarded(lambda: self._dispatch_post(path, read_json_body(self)))

    def _dispatch_post(self, path: str, body: Dict) -> None:
        st = self.state
        db = st.catalog_db

        if path == "/api/analyze/bird":
            send_json(self, handle_analyze_bird(st, body))
        elif path == "/api/analyze/bird/burst":
            send_json(self, handle_analyze_bird_burst(st, body))
        elif path == "/api/birds/confirm":
            send_json(self, handle_confirm_bird(st, body))
        elif path == "/api/birds/batch":
            if not st.classifier:
                raise ServiceUnavailableError(f"BioCLIP 2 classifier not ready: {st.classifier_error}")
            if body.get("action") == "cancel":
                st.bird_batch.cancel.set()
            else:
                min_focal = parse_body_float(body.get("minFocalLength"), "minFocalLength", default=0.0)
                started = st.bird_batch.start(
                    reanalyze=bool(body.get("reanalyze")),
                    mode=body.get("mode") or "fast",
                    root_id=body.get("rootId") or None,
                    folder=body.get("folder") or None,
                    camera=body.get("camera") or None,
                    lens=body.get("lens") or None,
                    year=body.get("year") or None,
                    min_focal=min_focal,
                )
                if not started:
                    raise ConflictError("Bird analysis is already running")
            send_json(self, st.bird_batch.status())
        elif path == "/api/curation":
            asset_id = body.get("assetId")
            if not asset_id:
                raise BadRequestError("assetId is required")
            rating = (
                parse_body_int(body["rating"], "rating")
                if ("rating" in body and body["rating"] is not None)
                else None
            )
            updated = db.set_curation(
                asset_id,
                rating=rating,
                favorite=body["favorite"] if "favorite" in body else None,
                tags=body["tags"] if "tags" in body else None,
                notes=body["notes"] if "notes" in body else None,
                watched=body["watched"] if "watched" in body else None,
            )
            send_json(self, updated)
        elif path == "/api/curation/batch":
            asset_ids = body.get("assetIds") or []
            if not isinstance(asset_ids, list) or not asset_ids:
                raise BadRequestError("assetIds array is required")
            rating = (
                parse_body_int(body["rating"], "rating")
                if ("rating" in body and body["rating"] is not None)
                else None
            )
            count = db.batch_curate(
                asset_ids,
                rating=rating,
                favorite=body["favorite"] if "favorite" in body else None,
                add_tags=body.get("addTags") or None,
                collection_id=body.get("collectionId") or None,
            )
            send_json(self, {"status": "OK", "updatedCount": count})
        elif path == "/api/collections":
            name = (body.get("name") or "").strip()
            if not name:
                raise BadRequestError("name is required")
            col_id = body.get("id") or stable_id("col", name, str(time.time()))
            col = db.create_collection(col_id, name, body.get("description") or "", body.get("color") or "sky")
            send_json(self, col)
        elif path == "/api/collections/items":
            col_id = body.get("collectionId")
            asset_id = body.get("assetId")
            if not col_id or not asset_id:
                raise BadRequestError("collectionId and assetId are required")
            db.modify_collection_item(col_id, asset_id, add=(body.get("action") != "remove"))
            send_json(self, {"status": "OK"})
        elif path == "/api/collections/export":
            send_json(self, export_collection(st, body))
        elif path == "/api/transcode/jobs":
            send_json(self, enqueue_transcode(st, body))
        elif path == "/api/transcode/jobs/cancel":
            jid = body.get("id")
            res = st.transcoder.cancel_job(jid) if jid else None
            if not res:
                raise NotFoundError("Unknown job")
            send_json(self, res)
        elif path == "/api/network":
            try:
                node = st.network_mgr.save_node(body)
            except ValueError as ve:
                raise BadRequestError(str(ve))
            send_json(self, node)
        elif path == "/api/network/test":
            if body.get("id"):
                try:
                    send_json(self, st.network_mgr.test_saved_node(body["id"]))
                except KeyError:
                    raise NotFoundError("Unknown node")
            else:
                send_json(
                    self,
                    st.network_mgr.test_node_config(
                        body.get("type") or "immich",
                        body.get("url") or "",
                        body.get("apiKey") or "",
                        username=body.get("username") or "",
                    ),
                )
        elif path == "/api/system/reveal":
            send_json(self, system_reveal(st, body))
        elif path == "/api/system/open":
            send_json(self, system_open(st, body))
        elif path == "/api/system/shutdown":
            # RES-01: Loopback-only graceful shutdown hook used by Electron main.cjs
            client_ip = (self.client_address[0] if self.client_address else "")
            if client_ip not in ("127.0.0.1", "::1"):
                raise ForbiddenError("Shutdown allowed only from loopback")
            send_json(self, {"status": "SHUTTING_DOWN"})
            st.request_server_shutdown()
        elif path == "/api/cache/clear-thumbs":
            freed, removed = 0, 0
            if os.path.isdir(st.thumb_dir):
                for fn in os.listdir(st.thumb_dir):
                    fp = os.path.join(st.thumb_dir, fn)
                    try:
                        if os.path.isfile(fp):
                            freed += os.path.getsize(fp)
                            os.remove(fp)
                            removed += 1
                    except OSError:
                        pass
            send_json(self, {"status": "CLEARED", "filesRemoved": removed, "freedBytes": freed})
        elif path == "/api/catalog/backup":
            bk = db.create_backup(st.backup_dir)
            send_json(self, {"status": "BACKED_UP", "backup": bk})
        elif path == "/api/catalog/restore":
            # RACE-05: Never overwrite active SQLite DB while background writers are running
            if st.scanner.get_status().get("state") == "scanning" or st.bird_batch.is_running():
                raise ConflictError("Cannot restore catalog while a library scan or bird batch analysis is running")
            fn = (body.get("filename") or "").strip()
            if not fn:
                raise BadRequestError("filename is required")
            try:
                restored = db.restore_backup(st.backup_dir, fn)
            except (ValueError, FileNotFoundError) as ve:
                raise BadRequestError(str(ve))
            st.invalidate_hot_caches()
            st.refresh_personal_prototypes()
            send_json(self, {"status": "RESTORED", **restored})
        elif path == "/api/subtitles/index-embedded":
            res_id = (body.get("resourceId") or "").strip()
            asset_id = (body.get("assetId") or "").strip()
            stream_idx = max(0, parse_body_int(body.get("stream"), "stream", default=0))
            res = db.get_resource(res_id) if res_id else None
            if not res:
                raise NotFoundError("Unknown video resource")
            asset_id = asset_id or res["asset_id"]
            vtt = extract_embedded_subtitle_vtt(res["file_path"], stream_idx, st.subcache_dir, res["id"])
            if not vtt:
                raise UnprocessableError("No extractable text subtitle stream found")
            cues = parse_vtt_cues(vtt)
            pl = db.get_payload(asset_id) or {}
            film_title = pl.get("title") or os.path.splitext(os.path.basename(res["file_path"]))[0]
            res_idx = db.index_embedded_film_quotes(asset_id, film_title, cues)
            send_json(self, {"status": "INDEXED", **res_idx})
        elif path == "/api/roots":
            send_json(self, add_root(st, body))
        elif path == "/api/roots/rescan":
            root_id = body.get("id")
            force_full = bool(body.get("forceFull", False))
            if root_id == "all":
                for r in db.list_roots():
                    st.scanner.request_scan(r["id"], force_full=force_full)
            elif not root_id or not db.get_root(root_id):
                raise NotFoundError("Unknown root")
            else:
                st.scanner.request_scan(root_id, force_full=force_full)
            send_json(self, {"status": "QUEUED", "scan": st.scanner.get_status()})
        elif path == "/api/playback/state":
            res_id = body.get("resourceId")
            if not res_id:
                raise BadRequestError("resourceId required")
            resume_sec = parse_body_float(body.get("resumeTimeSeconds"), "resumeTimeSeconds", default=0.0)
            db.update_playback_state(res_id, body.get("assetId", ""), resume_sec)
            send_json(self, {"status": "SAVED"})
        else:
            raise NotFoundError("Endpoint not found")

    # ------------------------------------------------------------------
    # DELETE
    # ------------------------------------------------------------------

    def do_DELETE(self):
        if not self._check_security():
            return
        parsed = urllib.parse.urlparse(self.path)
        query = urllib.parse.parse_qs(parsed.query)
        qdict = {k: v[0] for k, v in query.items() if v}
        self._run_guarded(lambda: self._dispatch_delete(parsed.path, qdict))

    def _dispatch_delete(self, path: str, qdict: Dict[str, str]) -> None:
        st = self.state
        db = st.catalog_db
        q1 = lambda k, d="": qdict.get(k, d)

        if path == "/api/roots":
            root_id = q1("id")
            if not db.get_root(root_id):
                raise NotFoundError("Unknown root")
            if st.scanner.get_status().get("rootId") == root_id:
                raise ConflictError("This folder is being scanned; try again when it finishes")
            if st.bird_batch.is_running():
                raise ConflictError("Cannot remove a library folder while bird batch analysis is running")
            db.remove_root(root_id)
            st.invalidate_hot_caches()
            send_json(self, {"status": "REMOVED"})
        elif path == "/api/birds/observations":
            obs_id = q1("id") or None
            asset_id = q1("assetId") or None
            if not obs_id and not asset_id:
                raise BadRequestError("id or assetId is required")
            send_json(self, handle_delete_bird_observation(st, obs_id=obs_id, asset_id=asset_id))
        elif path == "/api/collections":
            col_id = q1("id")
            if not col_id:
                raise BadRequestError("id is required")
            db.delete_collection(col_id)
            send_json(self, {"status": "DELETED"})
        elif path == "/api/network":
            nid = q1("id")
            if not nid:
                raise BadRequestError("id is required")
            st.network_mgr.delete_node(nid)
            send_json(self, {"status": "DELETED"})
        elif path == "/api/transcode/jobs":
            jid = q1("id")
            if not jid:
                raise BadRequestError("id is required")
            try:
                ok = st.transcoder.remove_job(jid)
            except RuntimeError as re_err:
                raise ConflictError(str(re_err))
            if not ok:
                raise NotFoundError("Unknown job")
            send_json(self, {"status": "DELETED"})
        else:
            raise NotFoundError("Endpoint not found")


def make_handler(app_state: AppState) -> Type[LocalShelfAPIHandler]:
    """Creates a `LocalShelfAPIHandler` class bound to the provided `AppState`."""

    class BoundLocalShelfAPIHandler(LocalShelfAPIHandler):
        state = app_state

    BoundLocalShelfAPIHandler.__name__ = "LocalShelfAPIHandler"
    return BoundLocalShelfAPIHandler
