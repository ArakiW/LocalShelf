#!/usr/bin/env python3
"""
Windows/backend/tests/test_unit_core.py

Fast, zero-ONNX backend regression test suite for LocalShelf Windows (v1.4.0).
Runs in <5s without `bioclip2_vit_l14.onnx` or `onnxruntime` (ideal for GitHub Actions CI).
Always uses isolated temporary directories (NEVER touches %LOCALAPPDATA%\\LocalShelfCatalog).

Run:
    python Windows/backend/tests/test_unit_core.py
"""

import base64
import http.client
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.parse
from http.server import ThreadingHTTPServer

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from api.bird_service import export_birds_birdreport_csv, export_birds_csv, export_birds_ebird_csv
from api.http_utils import safe_strftime
from api.router import make_handler
from api.state import AppState
from core.db import backup_health_repo
from core.geocoder import reverse_geocode
from core.library_scanner import resource_id, stable_id
from core.media_parser import MediaParser


def _try_create_dir_link(link_path: str, target_dir: str) -> bool:
    """Creates a directory symlink or Windows NTFS junction (works without admin rights)."""
    try:
        os.symlink(target_dir, link_path, target_is_directory=True)
        return True
    except OSError:
        pass
    if os.name == "nt":
        try:
            proc = subprocess.run(
                ["cmd", "/c", "mklink", "/J", link_path, target_dir],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=5,
            )
            return proc.returncode == 0 and os.path.isdir(link_path)
        except Exception:
            return False
    return False


def _remove_dir_link_safely(link_path: str) -> None:
    """Removes a junction/symlink without recursing into its target directory."""
    if not os.path.lexists(link_path):
        return
    try:
        os.rmdir(link_path)
    except OSError:
        try:
            os.unlink(link_path)
        except OSError:
            pass


class CoreUnitAndRegressionTests(unittest.TestCase):
    """Zero-ONNX unit & HTTP regression tests for SEC-*, BUG-*, RACE-*, and RES-* fixes."""

    tmp_root: str
    catalog_dir: str
    media_root: str
    outside_dir: str
    state: AppState
    httpd: ThreadingHTTPServer
    port: int
    base_url: str

    @classmethod
    def setUpClass(cls):
        cls.tmp_root = tempfile.mkdtemp(prefix="localshelf_unit_")
        cls.catalog_dir = os.path.join(cls.tmp_root, "LocalShelfCatalog")
        cls.media_root = os.path.join(cls.tmp_root, "MediaRoot")
        cls.outside_dir = os.path.join(cls.tmp_root, "OutsideSecret")
        os.makedirs(cls.media_root, exist_ok=True)
        os.makedirs(cls.outside_dir, exist_ok=True)

        # Boot isolated AppState with load_classifier=False (zero ONNX / GPU footprint)
        cls.state = AppState(catalog_dir=cls.catalog_dir, load_classifier=False)
        handler_cls = make_handler(cls.state)
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler_cls)
        cls.httpd.daemon_threads = True
        cls.state._httpd = cls.httpd
        cls.port = cls.httpd.server_address[1]
        cls.base_url = f"http://127.0.0.1:{cls.port}"
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        try:
            cls.httpd.shutdown()
            cls.httpd.server_close()
        except Exception:
            pass
        try:
            cls.state.shutdown()
        except Exception:
            pass
        shutil.rmtree(cls.tmp_root, ignore_errors=True)

    # --- HTTP helpers (closing HTTPError bodies cleanly to avoid ResourceWarnings) ---

    def _raw_request(self, method: str, path: str, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            hdrs = dict(headers or {})
            payload = None
            if body is not None:
                if isinstance(body, (bytes, bytearray)):
                    payload = bytes(body)
                elif isinstance(body, str):
                    payload = body.encode("utf-8")
                else:
                    payload = json.dumps(body).encode("utf-8")
                    hdrs.setdefault("Content-Type", "application/json")
            conn.request(method, path, body=payload, headers=hdrs)
            resp = conn.getresponse()
            raw = resp.read()
            resp_headers = dict(resp.getheaders())
            return resp.status, resp_headers, raw
        finally:
            conn.close()

    def api_json(self, method: str, path: str, body=None, headers=None):
        status, hdrs, raw = self._raw_request(method, path, body=body, headers=headers)
        data = json.loads(raw.decode("utf-8")) if raw else None
        return status, data

    # ------------------------------------------------------------------
    # 1. Security & ADR-001 Guards (SEC-01 .. SEC-06)
    # ------------------------------------------------------------------

    def test_01_sec01_system_open_blocks_executables_and_symlink_escape(self):
        db = self.state.catalog_db
        root_dir = os.path.join(self.tmp_root, "Sec01Root")
        os.makedirs(root_dir, exist_ok=True)
        root_id = stable_id("root", root_dir)
        db.add_root(root_id, root_dir)

        exe_file = os.path.join(root_dir, "installer.exe")
        bat_file = os.path.join(root_dir, "runme.bat")
        for fp in (exe_file, bat_file):
            with open(fp, "wb") as f:
                f.write(b"MZ")

        try:
            # Must block .exe and .bat inside a registered root (403)
            st_exe, err_exe = self.api_json("POST", "/api/system/open", {"path": exe_file})
            self.assertEqual(st_exe, 403, f"Expected 403 for .exe, got {st_exe}: {err_exe}")
            st_bat, err_bat = self.api_json("POST", "/api/system/open", {"path": bat_file})
            self.assertEqual(st_bat, 403, f"Expected 403 for .bat, got {st_bat}: {err_bat}")

            # Must block resourceId pointing to an outside secret file (403)
            secret_img = os.path.join(self.outside_dir, "secret.jpg")
            with open(secret_img, "wb") as f:
                f.write(b"\xff\xd8\xff\xd9")
            ext_res_id = resource_id(secret_img)
            db.insert_asset("outside_asset", "photo", "secret.jpg", time.time(), None)
            db.insert_resource(ext_res_id, "outside_asset", secret_img, "birdSource", 4)
            st_res, _ = self.api_json("POST", "/api/system/open", {"resourceId": ext_res_id})
            self.assertEqual(st_res, 403)
            st_rev, _ = self.api_json("POST", "/api/system/reveal", {"resourceId": ext_res_id})
            self.assertEqual(st_rev, 403)

            # Junction/symlink inside root pointing to OutsideSecret must be rejected (403)
            escape_link = os.path.join(root_dir, "escape_link")
            if _try_create_dir_link(escape_link, self.outside_dir):
                try:
                    via_link = os.path.join(escape_link, "secret.jpg")
                    st_link_open, _ = self.api_json("POST", "/api/system/open", {"path": via_link})
                    self.assertEqual(st_link_open, 403)
                    st_link_rev, _ = self.api_json("POST", "/api/system/reveal", {"path": via_link})
                    self.assertEqual(st_link_rev, 403)
                finally:
                    _remove_dir_link_safely(escape_link)
        finally:
            db.remove_root(root_id)

    def test_02_sec02_host_dns_rebinding_and_origin_null_csrf(self):
        # Foreign Host header (DNS rebinding) blocked with 403
        st, _ = self.api_json("GET", "/api/status", headers={"Host": "evil.example.com:48201"})
        self.assertEqual(st, 403)

        # Foreign Origin blocked with 403
        st, _ = self.api_json("GET", "/api/status", headers={"Origin": "https://evil.example.com"})
        self.assertEqual(st, 403)

        # Remote file:// host blocked with 403
        st, _ = self.api_json("GET", "/api/status", headers={"Origin": "file://evil.example.com/pwn.html"})
        self.assertEqual(st, 403)

        # Opaque Origin: null on mutating POST/DELETE from non-Electron browser blocked with 403
        st_post, _ = self.api_json(
            "POST",
            "/api/collections",
            {"name": "csrf"},
            headers={"Origin": "null", "User-Agent": "Mozilla/5.0 Chrome/130.0"},
        )
        self.assertEqual(st_post, 403)

        st_del, _ = self.api_json(
            "DELETE",
            "/api/collections?id=col_fake",
            headers={"Origin": "null", "User-Agent": "Mozilla/5.0 Chrome/130.0"},
        )
        self.assertEqual(st_del, 403)

        # Preflight OPTIONS for POST with Origin: null from regular browser blocked with 403
        st_opt, _, _ = self._raw_request(
            "OPTIONS",
            "/api/collections",
            headers={
                "Origin": "null",
                "User-Agent": "Mozilla/5.0 Chrome/130.0",
                "Access-Control-Request-Method": "POST",
            },
        )
        self.assertEqual(st_opt, 403)

        # Packaged Electron Origin: null + Electron/ UA is allowed
        st_el, data_el = self.api_json(
            "POST",
            "/api/collections",
            {"name": "ElectronAllowed"},
            headers={"Origin": "null", "User-Agent": "Mozilla/5.0 LocalShelf Electron/33.2.0"},
        )
        self.assertEqual(st_el, 200)
        self.state.catalog_db.delete_collection(data_el["id"])

    def test_03_sec03_transcoder_realpath_adr001_guard(self):
        db = self.state.catalog_db
        root_dir = os.path.join(self.tmp_root, "TranscodeRoRoot")
        os.makedirs(root_dir, exist_ok=True)
        root_id = stable_id("root", root_dir)
        db.add_root(root_id, root_dir)

        try:
            tc = self.state.transcoder
            # Direct write inside registered root blocked
            with self.assertRaises(ValueError):
                tc._validate_output_dir(root_dir)

            # Junction outside root pointing inside registered root blocked (realpath check)
            junc = os.path.join(self.tmp_root, "TranscodeBypassJunction")
            if _try_create_dir_link(junc, root_dir):
                try:
                    with self.assertRaises(ValueError):
                        tc._validate_output_dir(junc)
                finally:
                    _remove_dir_link_safely(junc)

            # Writing into source file's own directory outside catalog/exports blocked
            unregistered_src_dir = os.path.join(self.tmp_root, "UnregisteredVideoDir")
            os.makedirs(unregistered_src_dir, exist_ok=True)
            src_video = os.path.join(unregistered_src_dir, "clip.mkv")
            with open(src_video, "wb") as f:
                f.write(b"0000")
            with self.assertRaises(ValueError):
                tc._validate_output_dir(unregistered_src_dir, source_path=src_video)

            # Default catalog/exports dir is allowed
            ok_dir = tc._validate_output_dir(None, source_path=src_video)
            self.assertTrue(os.path.isdir(ok_dir))
        finally:
            db.remove_root(root_id)

    def test_04_sec04_catalog_prefix_sibling_and_bidirectional_root_overlap(self):
        # Catalog dir itself MUST be rejected (400)
        st, _ = self.api_json("POST", "/api/roots", {"path": self.catalog_dir})
        self.assertEqual(st, 400)

        # Sibling directory sharing catalog_dir's string prefix MUST be allowed (200)
        sibling_dir = self.catalog_dir + "Backup"
        os.makedirs(sibling_dir, exist_ok=True)
        st_sib, data_sib = self.api_json("POST", "/api/roots", {"path": sibling_dir})
        self.assertEqual(st_sib, 200, f"Sibling dir falsely blocked: {data_sib}")
        self._wait_scanner_idle()
        self.state.catalog_db.remove_root(data_sib["root"]["id"])

        # Bidirectional overlap: add child first, then adding parent MUST return 409!
        parent_dir = os.path.join(self.tmp_root, "OverlapParent")
        child_dir = os.path.join(parent_dir, "ChildPhotos")
        grandchild_dir = os.path.join(child_dir, "Birds")
        os.makedirs(grandchild_dir, exist_ok=True)

        st_c, data_c = self.api_json("POST", "/api/roots", {"path": child_dir})
        self.assertEqual(st_c, 200)
        self._wait_scanner_idle()
        try:
            # Child under existing root -> 409
            st_gc, _ = self.api_json("POST", "/api/roots", {"path": grandchild_dir})
            self.assertEqual(st_gc, 409)
            # Parent over existing root -> 409
            st_p, _ = self.api_json("POST", "/api/roots", {"path": parent_dir})
            self.assertEqual(st_p, 409)
        finally:
            self.state.catalog_db.remove_root(data_c["root"]["id"])

    def test_05_sec05_case_insensitive_xxe_doctype_refusal(self):
        parser = MediaParser()
        for idx, payload in enumerate((
            '<!doctype foo [<!entity xxe system "file:///C:/Windows/win.ini">]><movie><title>&xxe;</title></movie>',
            '<!DOCTYPE movie><movie><title>Blocked</title></movie>',
            '<!EnTiTy evil "boom"><movie><title>Blocked</title></movie>',
        )):
            nfo = os.path.join(self.tmp_root, f"xxe_{idx}.nfo")
            with open(nfo, "w", encoding="utf-8") as f:
                f.write(payload)
            parsed = parser.parse_kodi_nfo(nfo)
            self.assertIsNone(parsed["title"], f"XXE payload #{idx} was not refused")

    def test_06_sec06_invalid_base64_and_non_image_rejected_before_disk_write(self):
        # Set dummy classifier sentinel so /api/analyze/bird enters resolve_bird_source
        prev_clf = self.state.classifier
        self.state.classifier = object()  # type: ignore[assignment]
        try:
            before_files = set(os.listdir(self.state.upload_dir)) if os.path.isdir(self.state.upload_dir) else set()

            # 1) Invalid base64 -> 400
            st1, _ = self.api_json("POST", "/api/analyze/bird", {"imageBase64": "!!!not-base64!!!"})
            self.assertEqual(st1, 400)

            # 2) Valid base64 of non-image text -> 400
            fake_b64 = base64.b64encode(b"this is definitely not an image file").decode("ascii")
            st2, _ = self.api_json(
                "POST",
                "/api/analyze/bird",
                {"imageBase64": f"data:image/jpeg;base64,{fake_b64}", "filename": "fake.jpg"},
            )
            self.assertEqual(st2, 400)

            after_files = set(os.listdir(self.state.upload_dir)) if os.path.isdir(self.state.upload_dir) else set()
            self.assertEqual(before_files, after_files, "Rejected upload must NOT persist files in uploads/")
        finally:
            self.state.classifier = prev_clf

    # ------------------------------------------------------------------
    # 2. Functional Bug Regression Tests (BUG-01..BUG-20)
    # ------------------------------------------------------------------

    def test_07_bug01_bird_travel_pins_populated_with_species(self):
        db = self.state.catalog_db
        root_id = "root_bug01"
        pdir = os.path.join(self.tmp_root, "GeoBirds")
        os.makedirs(pdir, exist_ok=True)
        db.add_root(root_id, pdir)
        try:
            db.replace_root_contents(
                root_id,
                [
                    {
                        "assetId": "photo_geo_heron",
                        "kind": "photo",
                        "title": "Chongming Heron",
                        "sortKey": 1712300000.0,
                        "dirPath": pdir,
                        "payload": {
                            "assetId": "photo_geo_heron",
                            "title": "Chongming Heron",
                            "filename": "heron.jpg",
                            "folder": "GeoBirds",
                            "folderPath": pdir,
                            "takenAt": 1712300000.0,
                            "lat": 31.519,
                            "lng": 121.964,
                            "resourceId": "res_geo_heron",
                            "thumbUrl": "/api/thumb?id=res_geo_heron&size=480",
                        },
                        "resources": [("res_geo_heron", os.path.join(pdir, "heron.jpg"), "primaryOriginal", 12345)],
                        "fts": [],
                    }
                ],
                {"photos": 1},
            )
            db.insert_bird_observation(
                "photo_geo_heron:confirmed",
                "photo_geo_heron",
                "Ardea cinerea",
                "苍鹭",
                "Grey Heron",
                "Ardeidae",
                "USER_CONFIRMED",
                0.99,
                10.0,
                time.time(),
            )
            st, lib = self.api_json("GET", "/api/library")
            self.assertEqual(st, 200)
            self.assertGreaterEqual(len(lib["birdTravelPins"]), 1, "birdTravelPins should be populated")
            self.assertGreaterEqual(lib["birdTravelPins"][0]["birdCount"], 1)
            self.assertEqual(lib["birdTravelPins"][0]["topSpecies"][0]["name"], "苍鹭")
            self.assertGreaterEqual(lib["travelPins"][0]["birdCount"], 1)
        finally:
            db.delete_bird_observation(asset_id="photo_geo_heron")
            db.remove_root(root_id)

    def test_08_bug02_export_collection_includes_music_tracks_and_series_episodes(self):
        db = self.state.catalog_db
        src_dir = os.path.join(self.tmp_root, "MediaExportSrc")
        os.makedirs(src_dir, exist_ok=True)
        t1 = os.path.join(src_dir, "01_Track.flac")
        t2 = os.path.join(src_dir, "02_Track.flac")
        ep1 = os.path.join(src_dir, "Show_S01E01.mkv")
        for fp, content in ((t1, b"FLAC1" * 100), (t2, b"FLAC2" * 100), (ep1, b"MKV1" * 100)):
            with open(fp, "wb") as f:
                f.write(content)

        root_id = "root_bug02"
        db.add_root(root_id, src_dir)
        col = db.create_collection("col_bug02", "AudioAndSeries")
        try:
            db.replace_root_contents(
                root_id,
                [
                    {
                        "assetId": "album_bug02",
                        "kind": "album",
                        "title": "HiRes Album",
                        "sortKey": 100.0,
                        "dirPath": src_dir,
                        "payload": {"id": "album_bug02", "assetId": "album_bug02", "title": "HiRes Album"},
                        "resources": [
                            (resource_id(t1), t1, "track", os.path.getsize(t1)),
                            (resource_id(t2), t2, "track", os.path.getsize(t2)),
                        ],
                        "fts": [],
                    },
                    {
                        "assetId": "series_bug02",
                        "kind": "series",
                        "title": "Anime Show",
                        "sortKey": 90.0,
                        "dirPath": src_dir,
                        "payload": {"id": "series_bug02", "assetId": "series_bug02", "title": "Anime Show"},
                        "resources": [
                            (resource_id(ep1), ep1, "episode", os.path.getsize(ep1)),
                        ],
                        "fts": [],
                    },
                ],
                {"albums": 1, "series": 1},
            )
            db.modify_collection_item(col["id"], "album_bug02", add=True)
            db.modify_collection_item(col["id"], "series_bug02", add=True)

            st, exp = self.api_json("POST", "/api/collections/export", {"collectionId": col["id"]})
            self.assertEqual(st, 200)
            self.assertEqual(exp["exportedCount"], 3, f"Expected 2 tracks + 1 episode exported: {exp}")
            self.assertTrue(os.path.normcase(exp["outputDir"]).startswith(os.path.normcase(self.catalog_dir)))
            # Walk exported dir to verify all 3 files landed cleanly
            exported_files = [fn for _r, _d, files in os.walk(exp["outputDir"]) for fn in files]
            self.assertEqual(sorted(exported_files), ["01_Track.flac", "02_Track.flac", "Show_S01E01.mkv"])
        finally:
            db.delete_collection(col["id"])
            db.remove_root(root_id)

    def test_09_bug06_head_sends_zero_body_bytes(self):
        for path in ("/api/status", "/api/map/export?format=gpx"):
            st, hdrs, raw = self._raw_request("HEAD", path)
            self.assertEqual(st, 200, f"HEAD {path} returned {st}")
            cl = int(hdrs.get("Content-Length") or hdrs.get("content-length") or 0)
            self.assertGreater(cl, 0, f"HEAD {path} should still advertise Content-Length")
            self.assertEqual(raw, b"", f"HEAD {path} MUST NOT send a response body!")

    def test_10_bug07_query_series_does_not_mutate_cached_episodes(self):
        db = self.state.catalog_db
        root_id = "root_bug07"
        sdir = os.path.join(self.tmp_root, "SeriesCache")
        os.makedirs(sdir, exist_ok=True)
        db.add_root(root_id, sdir)
        try:
            db.replace_root_contents(
                root_id,
                [
                    {
                        "assetId": "series_cache_1",
                        "kind": "series",
                        "title": "Cached Show",
                        "sortKey": 50.0,
                        "dirPath": sdir,
                        "payload": {
                            "id": "series_cache_1",
                            "assetId": "series_cache_1",
                            "title": "Cached Show",
                            "episodes": [{"episodeNumber": 1, "resourceId": "res_ep_cache_1", "title": "Ep 1"}],
                        },
                        "resources": [("res_ep_cache_1", os.path.join(sdir, "ep1.mkv"), "episode", 1000)],
                        "fts": [],
                    }
                ],
                {"series": 1},
            )
            db.update_playback_state("res_ep_cache_1", "series_cache_1", 123.5)
            st, data = self.api_json("GET", "/api/series?page=1&pageSize=10")
            self.assertEqual(st, 200)
            self.assertEqual(data["items"][0]["episodes"][0]["resumeTimeSeconds"], 123.5)

            # Verify the shared readonly cache object was NEVER mutated!
            cached_series, _ = db.get_payloads_readonly("series")
            self.assertNotIn("resumeTimeSeconds", cached_series[0]["episodes"][0])
        finally:
            db.remove_root(root_id)

    def test_11_bug09_embedded_mkv_quote_schema_unified(self):
        db = self.state.catalog_db
        root_id = "root_bug09"
        fdir = os.path.join(self.tmp_root, "FilmQuotes")
        os.makedirs(fdir, exist_ok=True)
        db.add_root(root_id, fdir)
        try:
            db.replace_root_contents(
                root_id,
                [
                    {
                        "assetId": "film_bug09",
                        "kind": "film",
                        "title": "Arrival",
                        "sortKey": 100.0,
                        "dirPath": fdir,
                        "payload": {
                            "assetId": "film_bug09",
                            "title": "Arrival",
                            "year": 2016,
                            "poster": "/api/thumb?id=res_arr&size=480",
                            "resourceId": "res_arr",
                            "playable": True,
                            "folderPath": fdir,
                        },
                        "resources": [("res_arr", os.path.join(fdir, "arrival.mkv"), "primaryOriginal", 2000)],
                        "fts": [],
                    }
                ],
                {"films": 1},
            )
            res = db.index_embedded_film_quotes(
                "film_bug09",
                "Arrival",
                [
                    {"timestamp": "00:10:05", "seconds": 605.0, "text": "语言是文明的基石"},
                    {"timestamp": "00:20:10", "seconds": 1210.0, "text": "Language is the foundation"},
                ],
            )
            self.assertEqual(res["cuesIndexed"], 2)
            pl = db.get_payload("film_bug09")
            self.assertEqual(pl["scenes"][0]["timestampSeconds"], 605.0)
            self.assertEqual(pl["scenes"][0]["seconds"], 605.0)
            self.assertEqual(pl["quotes"][0]["textZh"], "语言是文明的基石")
            self.assertEqual(pl["quotes"][0]["textEn"], "")
            self.assertEqual(pl["quotes"][1]["textEn"], "Language is the foundation")
            self.assertEqual(pl["quotes"][1]["textZh"], "")
            self.assertTrue(pl["quotes"][0]["badge"])
            self.assertEqual(pl["quotes"][0]["year"], 2016)
            fts_hits = db.search_fts("foundation", kinds=["quote"])
            self.assertTrue(fts_hits)
            self.assertEqual(fts_hits[0]["timestampSeconds"], 1210.0)
            self.assertEqual(fts_hits[0]["year"], 2016)
            self.assertEqual(fts_hits[0]["poster"], "/api/thumb?id=res_arr&size=480")
        finally:
            db.remove_root(root_id)

    def test_12_bug11_duplicate_finder_distinct_size_groups(self):
        db = self.state.catalog_db
        root_id = "root_bug11"
        ddir = os.path.join(self.tmp_root, "DupTest")
        os.makedirs(ddir, exist_ok=True)
        db.add_root(root_id, ddir)
        try:
            assets = []
            # Create 3 distinct duplicate size buckets (>256KB each) with 2 files each
            for b_idx, sz in enumerate((270_000, 290_000, 310_000)):
                blob = bytes([65 + b_idx]) * sz
                for copy_idx in range(2):
                    fp = os.path.join(ddir, f"dup_{b_idx}_{copy_idx}.jpg")
                    with open(fp, "wb") as f:
                        f.write(blob)
                    aid = f"photo_dup_{b_idx}_{copy_idx}"
                    rid = resource_id(fp)
                    assets.append({
                        "assetId": aid,
                        "kind": "photo",
                        "title": os.path.basename(fp),
                        "sortKey": float(b_idx),
                        "dirPath": ddir,
                        "payload": {"assetId": aid, "title": os.path.basename(fp), "folderPath": ddir},
                        "resources": [(rid, fp, "primaryOriginal", sz)],
                        "fts": [],
                    })
            db.replace_root_contents(root_id, assets, {"photos": len(assets)})
            res = db.find_duplicate_files(limit=10)
            self.assertEqual(res["groupCount"], 3)
            self.assertEqual(res["reclaimableBytes"], 270_000 + 290_000 + 310_000)
        finally:
            db.remove_root(root_id)

    def test_13_bug12_negative_pre1970_timestamp_safe_formatting(self):
        # Must never raise OSError [Errno 22] on Windows C runtime
        self.assertIsInstance(safe_strftime(-86400000.0, "%Y-%m-%d"), str)
        self.assertEqual(safe_strftime(1e20, "%Y-%m-%d"), "")
        self.assertEqual(safe_strftime(None, "%Y-%m-%d"), "")

        # Verify bird CSV / eBird / BirdReport exports survive a negative observationDate
        db = self.state.catalog_db
        db.insert_bird_observation(
            "photo_neg_ts:auto",
            "photo_neg_ts",
            "Ardea cinerea",
            "苍鹭",
            "Grey Heron",
            "Ardeidae",
            "SPECIES_CANDIDATE",
            0.9,
            9.0,
            -86400000.0,
        )
        try:
            self.assertIn("Ardea cinerea", export_birds_csv(self.state))
            self.assertIn("Ardea,cinerea", export_birds_ebird_csv(self.state))
            self.assertIn("苍鹭", export_birds_birdreport_csv(self.state))
        finally:
            db.delete_bird_observation(asset_id="photo_neg_ts")

    def test_14_bug13_curated_uploaded_photo_search_kind_is_photo(self):
        db = self.state.catalog_db
        root_id = "root_bug13"
        udir = os.path.join(self.tmp_root, "UploadedCurated")
        os.makedirs(udir, exist_ok=True)
        db.add_root(root_id, udir)
        aid = "uploaded_photo_unique_99"
        try:
            db.replace_root_contents(
                root_id,
                [
                    {
                        "assetId": aid,
                        "kind": "photo",
                        "title": "Uploaded Kingfisher",
                        "sortKey": 100.0,
                        "dirPath": udir,
                        "payload": {
                            "assetId": aid,
                            "title": "Uploaded Kingfisher",
                            "thumbUrl": "/api/thumb?id=res_up99&size=480",
                            "folderPath": udir,
                        },
                        "resources": [("res_up99", os.path.join(udir, "kf.jpg"), "birdSource", 1024)],
                        "fts": [],
                    }
                ],
                {"photos": 1},
            )
            db.set_curation(aid, tags=["独一无二标签XYZ"], notes="special tag search")
            st, hits = self.api_json("GET", "/api/search?q=" + urllib.parse.quote("独一无二标签XYZ"))
            self.assertEqual(st, 200)
            matched = [h for h in hits if h["assetId"] == aid]
            self.assertEqual(len(matched), 1)
            self.assertEqual(matched[0]["kind"], "photo", f"Expected kind='photo', got {matched[0]}")
        finally:
            db.remove_root(root_id)

    def test_15_bug15_bad_query_params_and_malformed_json_return_400(self):
        for bad_url in (
            "/api/photos?page=abc",
            "/api/photos?minFocalLength=notanumber",
            "/api/photos?minRating=xyz",
            "/api/search?q=test&limit=oops",
            "/api/library/duplicates?limit=bad",
            "/api/birds/observations?limit=abc",
        ):
            st, err = self.api_json("GET", bad_url)
            self.assertEqual(st, 400, f"GET {bad_url} expected 400, got {st}: {err}")

        # Malformed JSON body -> 400
        st_json, _ = self.api_json(
            "POST",
            "/api/collections",
            body=b"{not valid json",
            headers={"Content-Type": "application/json"},
        )
        self.assertEqual(st_json, 400)

        # Non-object JSON body -> 400
        st_arr, _ = self.api_json(
            "POST",
            "/api/collections",
            body=b"[1, 2, 3]",
            headers={"Content-Type": "application/json"},
        )
        self.assertEqual(st_arr, 400)

    def test_16_bug16_explicit_zero_rating_respected(self):
        db = self.state.catalog_db
        aid = "film_bug16_zero"
        with db.lock, db.conn:
            db.conn.execute(
                "INSERT OR REPLACE INTO film_rating (asset_id, user_rating, updated_date) VALUES (?, 5, 1.0);",
                (aid,),
            )
            db.conn.execute(
                "INSERT OR REPLACE INTO asset_curation (asset_id, rating, favorite, tags_json, notes, watched, updated_date) "
                "VALUES (?, 0, 1, '[]', '', 0, 1.0);",
                (aid,),
            )
        db._bump("curation")
        self.assertEqual(db.get_curation(aid)["rating"], 0)
        self.assertEqual(db.get_all_curations()[aid]["rating"], 0)

    def test_17_bug17_cjk_fts5_precision_and_single_char(self):
        db = self.state.catalog_db
        root_id = "root_bug17"
        pdir = os.path.join(self.tmp_root, "CjkFts")
        os.makedirs(pdir, exist_ok=True)
        db.add_root(root_id, pdir)
        try:
            db.replace_root_contents(
                root_id,
                [
                    {
                        "assetId": "photo_cjk_target",
                        "kind": "photo",
                        "title": "苍鹭湿地",
                        "sortKey": 20.0,
                        "dirPath": pdir,
                        "payload": {"assetId": "photo_cjk_target", "title": "苍鹭湿地", "folderPath": pdir},
                        "resources": [],
                        "fts": [("苍鹭湿地", "崇明东滩观鸟记录 서울", "photo", {})],
                    },
                    {
                        "assetId": "photo_cjk_noise",
                        "kind": "photo",
                        "title": "地铁站",
                        "sortKey": 10.0,
                        "dirPath": pdir,
                        "payload": {"assetId": "photo_cjk_noise", "title": "地铁站", "folderPath": pdir},
                        "resources": [],
                        "fts": [("地铁站", "城市地下铁道", "photo", {})],
                    },
                ],
                {"photos": 2},
            )
            # Multi-char CJK phrase uses AND bigrams: MUST NOT match unrelated doc sharing only "地"
            hits = db.search_fts("苍鹭湿地")
            self.assertEqual([h["assetId"] for h in hits], ["photo_cjk_target"])

            # Single-character CJK query still works
            hits_1 = db.search_fts("鹭")
            self.assertEqual([h["assetId"] for h in hits_1], ["photo_cjk_target"])

            # Hangul support works
            hits_kr = db.search_fts("서울")
            self.assertEqual([h["assetId"] for h in hits_kr], ["photo_cjk_target"])
        finally:
            db.remove_root(root_id)

    def test_18_bug20_high_latitude_tromso_geocoding(self):
        exact = reverse_geocode(69.649, 18.955)
        self.assertEqual(exact["cityZH"], "特罗姆瑟")
        self.assertEqual(exact["countryCode"], "NO")

        # ~135 km east of Tromsø (> 3.5 deg longitude at 69.6°N!) — used to fail before latitude-scaled lng pre-filter
        east_fjord = reverse_geocode(69.65, 22.45)
        self.assertEqual(east_fjord["cityZH"], "特罗姆瑟")

    # ------------------------------------------------------------------
    # 3. Concurrency, Restore Safety & Clean Shutdown (RACE-01, RACE-05, RES-01)
    # ------------------------------------------------------------------

    def test_19_race01_concurrent_set_curation_atomic(self):
        db = self.state.catalog_db
        aid = "photo_race01"
        errs = []

        def writer_fav():
            try:
                for _ in range(30):
                    db.set_curation(aid, favorite=True, tags=["湿地"])
            except Exception as exc:
                errs.append(exc)

        def writer_rate():
            try:
                for _ in range(30):
                    db.set_curation(aid, rating=5, notes="atomic-check", watched=True)
            except Exception as exc:
                errs.append(exc)

        t1 = threading.Thread(target=writer_fav)
        t2 = threading.Thread(target=writer_rate)
        t1.start()
        t2.start()
        t1.join()
        t2.join()
        self.assertFalse(errs, f"Concurrent set_curation raised: {errs}")
        final = db.get_curation(aid)
        self.assertTrue(final["favorite"])
        self.assertEqual(final["rating"], 5)
        self.assertEqual(final["notes"], "atomic-check")
        self.assertTrue(final["watched"])
        self.assertIn("湿地", final["tags"])

    def test_20_race05_restore_conflict_guard_and_zip_bomb_ceiling(self):
        bk = self.state.catalog_db.create_backup(self.state.backup_dir)
        bk_name = bk["filename"]

        # 1) Restore MUST return 409 Conflict when scanner is actively scanning
        orig_state = self.state.scanner.status["state"]
        try:
            self.state.scanner._set(state="scanning")
            st_scan, _ = self.api_json("POST", "/api/catalog/restore", {"filename": bk_name})
            self.assertEqual(st_scan, 409)
        finally:
            self.state.scanner._set(state=orig_state)

        # 2) Restore MUST return 409 Conflict when bird_batch is running
        with self.state.bird_batch.lock:
            prev_batch = self.state.bird_batch.state_dict["state"]
            self.state.bird_batch.state_dict["state"] = "running"
        try:
            st_bb, _ = self.api_json("POST", "/api/catalog/restore", {"filename": bk_name})
            self.assertEqual(st_bb, 409)
        finally:
            with self.state.bird_batch.lock:
                self.state.bird_batch.state_dict["state"] = prev_batch

        # 3) Zip-bomb uncompressed size ceiling rejects oversized backup
        orig_limit = backup_health_repo.MAX_BACKUP_UNCOMPRESSED_BYTES
        try:
            backup_health_repo.MAX_BACKUP_UNCOMPRESSED_BYTES = 128
            with self.assertRaises(ValueError) as ctx:
                self.state.catalog_db.restore_backup(self.state.backup_dir, bk_name)
            self.assertIn("maximum allowed", str(ctx.exception))
        finally:
            backup_health_repo.MAX_BACKUP_UNCOMPRESSED_BYTES = orig_limit

    def test_21_res01_db_close_transcoder_shutdown_and_http_shutdown_endpoint(self):
        # Dedicated throwaway AppState + HTTP server to verify full shutdown lifecycle cleanly
        iso_dir = os.path.join(self.tmp_root, "ShutdownIso")
        iso_state = AppState(catalog_dir=iso_dir, load_classifier=False)
        iso_httpd = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(iso_state))
        iso_httpd.daemon_threads = True
        iso_state._httpd = iso_httpd
        iso_port = iso_httpd.server_address[1]
        t = threading.Thread(target=iso_httpd.serve_forever, daemon=True)
        t.start()

        # Verify idempotent transcoder.shutdown() & db.close() via POST /api/system/shutdown
        conn = http.client.HTTPConnection("127.0.0.1", iso_port, timeout=5)
        try:
            conn.request("POST", "/api/system/shutdown", body=b"{}", headers={"Content-Type": "application/json"})
            resp = conn.getresponse()
            body = json.loads(resp.read().decode("utf-8"))
            self.assertEqual(resp.status, 200)
            self.assertEqual(body["status"], "SHUTTING_DOWN")
        finally:
            conn.close()

        t.join(timeout=5)
        self.assertFalse(t.is_alive(), "HTTP server should exit cleanly after /api/system/shutdown")
        iso_httpd.server_close()

        # Calling shutdown / close again must be strictly idempotent
        iso_state.transcoder.shutdown()
        iso_state.catalog_db.close()
        iso_state.shutdown()
        self.assertTrue(iso_state.catalog_db._closed)

    # --- Helpers ---

    def _wait_scanner_idle(self, timeout_s: float = 5.0):
        deadline = time.time() + timeout_s
        while time.time() < deadline:
            st = self.state.scanner.get_status()
            if st.get("state") == "idle" and not st.get("queued"):
                return
            time.sleep(0.05)


if __name__ == "__main__":
    unittest.main(verbosity=2)
