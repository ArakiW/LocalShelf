#!/usr/bin/env python3
"""
Windows/backend/tests/test_localshelf.py

Comprehensive automated test suite for LocalShelf Windows Edition (v1.2.0).
Always uses an isolated temporary catalog directory (LOCALSHELF_CATALOG_DIR) so the
user's real %LOCALAPPDATA%\\LocalShelfCatalog database is never touched.

Run:
    python Windows/backend/tests/test_localshelf.py
"""

import io
import os
import sys
import json
import time
import shutil
import base64
import sqlite3
import tempfile
import unittest
import threading
import subprocess
import urllib.error
import urllib.parse
import urllib.request
from http.server import ThreadingHTTPServer

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

# Isolate catalog dir BEFORE importing server.py
TEST_ROOT = tempfile.mkdtemp(prefix="localshelf_test_")
TEST_CATALOG_DIR = os.path.join(TEST_ROOT, "catalog")
os.environ["LOCALSHELF_CATALOG_DIR"] = TEST_CATALOG_DIR

BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND_DIR)

from models.bioclip2_onnx import (
    BioCLIP2ONNXClassifier, MANIFEST_PATH, TAXONOMY_LIST, TAXONOMY_BY_SCI,
    search_taxonomy, build_geo_temporal_advisory,
)
from core.media_parser import MediaParser
from core.geocoder import reverse_geocode
from core.library_scanner import (
    find_ffmpeg_tool, probe_media_file, make_thumbnail, is_camera_clip_filename,
    extract_embedded_subtitle_vtt,
)
import server as srv


class LocalShelfEndToEndTests(unittest.TestCase):
    httpd = None
    port = None
    base_url = None
    media_root = None

    @classmethod
    def setUpClass(cls):
        # Start embedded test HTTP server on ephemeral port
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), srv.LocalShelfAPIHandler)
        cls.port = cls.httpd.server_address[1]
        cls.base_url = f"http://127.0.0.1:{cls.port}"
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

        # Build a realistic synthetic media folder (photos, duplicates, movies, camera clips, NFO, SRT, audio)
        cls.media_root = os.path.join(TEST_ROOT, "media_lib")
        os.makedirs(os.path.join(cls.media_root, "Photos", "Birds"), exist_ok=True)
        os.makedirs(os.path.join(cls.media_root, "Photos", "Dups"), exist_ok=True)
        os.makedirs(os.path.join(cls.media_root, "Movies", "Interstellar"), exist_ok=True)
        os.makedirs(os.path.join(cls.media_root, "CameraClips"), exist_ok=True)

        # Copy real bird fixture twice (same mtime => rapid shutter burst; DSC0003 offset by 10 min)
        fdir = srv.FIXTURES_DIR
        p1 = os.path.join(cls.media_root, "Photos", "Birds", "DSC0001.jpg")
        p2 = os.path.join(cls.media_root, "Photos", "Birds", "DSC0002.jpg")
        p3 = os.path.join(cls.media_root, "Photos", "Birds", "DSC0003.jpg")
        shutil.copy2(os.path.join(fdir, "ICE_0742.jpg"), p1)
        shutil.copy2(os.path.join(fdir, "ICE_0742.jpg"), p2)
        shutil.copy2(os.path.join(fdir, "ICE_0096.jpg"), p3)
        now_t = time.time()
        os.utime(p1, (now_t, now_t))
        os.utime(p2, (now_t, now_t + 0.5))
        os.utime(p3, (now_t - 600, now_t - 600))

        # Exact large duplicate (>256 KB) for duplicate audit verification
        dup_data = os.urandom(300 * 1024)
        for idx, sub in enumerate(("Photos/Birds", "Photos/Dups")):
            p = os.path.join(cls.media_root, sub, f"large_copy_{idx}.jpg")
            # Write valid JPEG header + padding so PIL/scanner sees it cleanly
            im = Image.new("RGB", (400, 300), (20, 80, 120))
            buf = io.BytesIO()
            im.save(buf, "JPEG", quality=95)
            with open(p, "wb") as f:
                f.write(buf.getvalue() + dup_data)
            os.utime(p, (now_t - 1200, now_t - 1200))

        # Synthetic video via ffmpeg for real video thumbnail, ffprobe, multi-edition, and transcoder tests
        ffmpeg = find_ffmpeg_tool("ffmpeg")
        if ffmpeg:
            mov1 = os.path.join(cls.media_root, "Movies", "Interstellar", "Interstellar.2014.Theatrical.1080p.mp4")
            mov2 = os.path.join(cls.media_root, "Movies", "Interstellar", "Interstellar.2014.Directors.Cut.2160p.HDR.mkv")
            clip = os.path.join(cls.media_root, "CameraClips", "DSC09999.MP4")
            subprocess.check_call([
                ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
                "-f", "lavfi", "-i", "testsrc=duration=2:size=320x240:rate=24",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", mov1,
            ], creationflags=srv.SUBPROCESS_FLAGS)
            shutil.copy2(mov1, mov2)
            shutil.copy2(mov1, clip)

            # Kodi NFO + Bilingual SRT
            with open(os.path.join(cls.media_root, "Movies", "Interstellar", "movie.nfo"), "w", encoding="utf-8") as f:
                f.write("""<?xml version="1.0" encoding="UTF-8"?>
<movie>
  <title>Interstellar</title>
  <year>2014</year>
  <director>Christopher Nolan</director>
  <genre>Sci-Fi</genre>
  <plot>Explorers travel through a wormhole in space.</plot>
  <rating>8.7</rating>
</movie>""")
            with open(os.path.join(cls.media_root, "Movies", "Interstellar", "Interstellar.2014.Theatrical.1080p.srt"), "w", encoding="utf-8") as f:
                f.write("1\n00:00:00,200 --> 00:00:01,800\nDo not go gentle into that good night 不要温和地走进那个良夜\n\n")

    @classmethod
    def tearDownClass(cls):
        if cls.httpd:
            cls.httpd.shutdown()
            cls.httpd.server_close()
        try:
            srv.catalog_db.conn.close()
        except Exception:
            pass
        shutil.rmtree(TEST_ROOT, ignore_errors=True)

    def api_get(self, path, headers=None):
        req = urllib.request.Request(self.base_url + path, headers=headers or {}, method="GET")
        with urllib.request.urlopen(req, timeout=30) as r:
            ct = r.headers.get("Content-Type", "")
            raw = r.read()
            return r.status, (json.loads(raw.decode("utf-8")) if "application/json" in ct else raw)

    def api_post(self, path, body, headers=None):
        hdrs = {"Content-Type": "application/json", **(headers or {})}
        req = urllib.request.Request(self.base_url + path, data=json.dumps(body).encode("utf-8"), headers=hdrs, method="POST")
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.status, json.loads(r.read().decode("utf-8"))

    def api_delete(self, path):
        req = urllib.request.Request(self.base_url + path, method="DELETE")
        with urllib.request.urlopen(req, timeout=15) as r:
            return r.status, json.loads(r.read().decode("utf-8"))

    # ------------------------------------------------------------------
    # 1. Taxonomy Coverage (325/325)
    # ------------------------------------------------------------------

    def test_01_complete_325_taxonomy(self):
        with open(MANIFEST_PATH, "r", encoding="utf-8") as f:
            manifest = json.load(f)
        ordered = manifest["orderedTaxonIDs"]
        self.assertEqual(len(ordered), 325)
        self.assertEqual(len(TAXONOMY_LIST), 325)
        for sp in ordered:
            self.assertIn(sp, TAXONOMY_BY_SCI, f"Missing taxonomy for {sp}")
            t = TAXONOMY_BY_SCI[sp]
            self.assertTrue(t["commonNameZH"] and t["commonNameZH"] != sp, f"Missing ZH for {sp}")
            self.assertTrue(t["commonNameEN"] and t["commonNameEN"] != sp, f"Missing EN for {sp}")
            self.assertTrue(t["family"] and t["family"] != "Aves", f"Missing family for {sp}")
            self.assertTrue(t["familyZH"] and t["familyZH"] != "鸟纲", f"Missing familyZH for {sp}")
            self.assertTrue(t["order"] and t["orderZH"])

        # Bilingual, protection level & alias search checks
        self.assertGreaterEqual(len(search_taxonomy("翠鸟")), 5)
        self.assertTrue(any(x["scientificName"] == "Pica serica" for x in search_taxonomy("Pica pica")))
        self.assertTrue(any(x["scientificName"] == "Streptopelia chinensis" for x in search_taxonomy("Spilopelia chinensis")))
        cn1 = search_taxonomy(protection="CN-I")
        cn2 = search_taxonomy(protection="CN-II")
        self.assertGreaterEqual(len(cn1), 8)
        self.assertGreaterEqual(len(cn2), 45)
        for item in TAXONOMY_LIST:
            self.assertIn(item.get("protectionLevel"), ("CN-I", "CN-II", "LC"))
            self.assertTrue(item.get("guildZH"))

    # ------------------------------------------------------------------
    # 2. BioCLIP 2++ AI Bird Recognition Accuracy, Tiles, Crop & Negatives
    # ------------------------------------------------------------------

    def test_02_bioclip2_regression_17_of_17(self):
        clf = srv.classifier
        self.assertIsNotNone(clf, "BioCLIP 2 classifier must load")
        expected = {
            "ICE_0096.jpg": "Dicrurus leucophaeus",
            "ICE_0100.jpg": "Dicrurus leucophaeus",
            "ICE_0308.jpg": "Clamator coromandus",
            "ICE_0576.jpg": "Phylloscopus proregulus",
            "ICE_0590.jpg": "Phylloscopus proregulus",
            "ICE_0742.jpg": "Ardea cinerea",
            "ICE_7438.jpg": "Cyanoptila cyanomelana",
            "ICE_7538.jpg": "Cyanoptila cyanomelana",
            "ICE_8347.jpg": "Phylloscopus borealis",
            "ICE_8693.jpg": "Ficedula albicilla",
            "ICE_8755.jpg": "Cyanoptila cyanomelana",
            "ICE_8772.jpg": "Cyanoptila cyanomelana",
            "ICE_9371.jpg": "Terpsiphone incei",
            "ICE_9379.jpg": "Terpsiphone incei",
            "ICE_9576.jpg": "Terpsiphone incei",
            "ICE_9576-2.jpg": "Terpsiphone incei",
            "ICE_9631.jpg": "Oriolus chinensis",
        }
        for fn, exp_sp in expected.items():
            res = clf.classify(os.path.join(srv.FIXTURES_DIR, fn), mode="smart")
            self.assertTrue(res["presenceGatePassed"], f"{fn} unexpectedly failed presence gate")
            self.assertEqual(res["rawTop1Species"], exp_sp, f"{fn} predicted {res['rawTop1Species']} != {exp_sp}")
            self.assertNotEqual(res["emittedState"], "NO_BIRD_DETECTED")
            self.assertTrue(res["familyZH"])

    def test_03_bioclip2_small_offcenter_and_manual_crop(self):
        clf = srv.classifier
        bird = Image.open(os.path.join(srv.FIXTURES_DIR, "ICE_0308.jpg")).convert("RGB")
        # Construct blurred green forest canvas with small cuckoo in bottom-right corner
        bg = Image.new("RGB", (1400, 960), (45, 78, 38))
        draw = ImageDraw.Draw(bg)
        rng = np.random.default_rng(11)
        for _ in range(90):
            x, y, r = int(rng.integers(0, 1400)), int(rng.integers(0, 960)), int(rng.integers(20, 110))
            draw.ellipse((x - r, y - r, x + r, y + r), fill=(int(rng.integers(30, 80)), int(rng.integers(60, 120)), int(rng.integers(25, 65))))
        bg = bg.filter(ImageFilter.GaussianBlur(radius=18))
        bg.paste(bird.resize((360, 360), Image.Resampling.LANCZOS), (980, 540))

        # Smart mode finds it automatically
        res_smart = clf.classify(bg, mode="smart")
        self.assertEqual(res_smart["rawTop1Species"], "Clamator coromandus")
        self.assertTrue(res_smart["presenceGatePassed"])

        # Manual ROI crop tightly around bottom-right bird
        res_crop = clf.classify(bg, crop={"x": 0.68, "y": 0.54, "w": 0.30, "h": 0.42})
        self.assertTrue(res_crop["manualCropApplied"])
        self.assertEqual(res_crop["rawTop1Species"], "Clamator coromandus")
        self.assertGreater(res_crop["rawTop1Confidence"], 0.90)

    def test_04_bioclip2_non_bird_negative_rejection(self):
        clf = srv.classifier
        rng = np.random.default_rng(99)
        negatives = [
            Image.new("RGB", (800, 600), (40, 110, 50)),
            Image.new("RGB", (800, 600), (120, 175, 235)),
            Image.fromarray(rng.integers(0, 255, (600, 800, 3), dtype=np.uint8)),
        ]
        for idx, im in enumerate(negatives):
            res = clf.classify(im, mode="smart", presence_gate_bypassed=False)
            self.assertEqual(res["emittedState"], "NO_BIRD_DETECTED", f"Negative #{idx} false positive: {res['rawTop1Species']} peak={res['peakCosine']}")

    def test_05_bioclip2_fast_batch(self):
        clf = srv.classifier
        imgs = [
            Image.open(os.path.join(srv.FIXTURES_DIR, "ICE_0742.jpg")).convert("RGB"),
            Image.open(os.path.join(srv.FIXTURES_DIR, "ICE_9631.jpg")).convert("RGB"),
        ]
        outs = clf.classify_batch_fast(imgs)
        self.assertEqual(len(outs), 2)
        self.assertEqual(outs[0]["rawTop1Species"], "Ardea cinerea")
        self.assertEqual(outs[1]["rawTop1Species"], "Oriolus chinensis")

    # ------------------------------------------------------------------
    # 3. Scanner, Paginated APIs, Curation, Burst Confirm & Export
    # ------------------------------------------------------------------

    def test_06_library_scan_pagination_curation_and_birds_api(self):
        # Add synthetic media root & wait for scan
        st, added = self.api_post("/api/roots", {"path": self.media_root})
        self.assertEqual(st, 200)
        for _ in range(60):
            _, scan = self.api_get("/api/scan/status")
            if scan["state"] == "idle" and not scan["queued"]:
                break
            time.sleep(0.2)

        # Photos paginated query
        st, ph = self.api_get("/api/photos?page=1&pageSize=20")
        self.assertEqual(st, 200)
        self.assertFalse(ph["isSample"])
        self.assertGreaterEqual(ph["total"], 4)
        burst_photo = next((p for p in ph["items"] if p["filename"] == "DSC0001.jpg"), None)
        self.assertIsNotNone(burst_photo)
        self.assertTrue(burst_photo["burstGroupId"], "DSC0001 & DSC0002 should be grouped as a burst")

        # Analyze via base64 upload (browser drag-and-drop path!)
        with open(os.path.join(srv.FIXTURES_DIR, "ICE_0742.jpg"), "rb") as f:
            b64 = base64.b64encode(f.read()).decode("ascii")
        st, up_res = self.api_post("/api/analyze/bird", {"imageBase64": f"data:image/jpeg;base64,{b64}", "filename": "heron_drop.jpg", "mode": "smart"})
        self.assertEqual(st, 200)
        self.assertEqual(up_res["emittedScientificName"], "Ardea cinerea")

        # Confirm with applyToBurst + field notes
        st, conf = self.api_post("/api/birds/confirm", {
            "assetId": burst_photo["assetId"],
            "scientificName": "Ardea cinerea",
            "notes": "Wetland morning burst",
            "applyToBurst": True,
        })
        self.assertEqual(st, 200)
        self.assertEqual(conf["confirmedCount"], 2)

        # Checklist + CSV/JSON exports
        st, cl = self.api_get("/api/birds/checklist")
        self.assertEqual(st, 200)
        self.assertGreaterEqual(cl["uniqueSpecies"], 1)
        st, csv_bytes = self.api_get("/api/birds/export?format=csv")
        self.assertEqual(st, 200)
        self.assertTrue(csv_bytes.startswith(b"\xef\xbb\xbf"))  # UTF-8 BOM for Excel
        self.assertIn("苍鹭", csv_bytes.decode("utf-8"))

        # Universal curation (rating + favorite + tags + notes)
        st, cur = self.api_post("/api/curation", {
            "assetId": burst_photo["assetId"],
            "rating": 5, "favorite": True, "tags": ["湿地", "heron"], "notes": "Sharp focus",
        })
        self.assertEqual(st, 200)
        self.assertEqual(cur["rating"], 5)
        self.assertTrue(cur["favorite"])

        # Verify tag search finds the photo
        st, sr = self.api_get("/api/search?q=" + urllib.parse.quote("湿地"))
        self.assertEqual(st, 200)
        self.assertTrue(any(r["assetId"] == burst_photo["assetId"] for r in sr))

        # Films: movies vs camera clips + multi-edition grouping + ffprobe + video thumb
        if find_ffmpeg_tool("ffmpeg"):
            st, films_movies = self.api_get("/api/films?clipFilter=movies")
            self.assertEqual(st, 200)
            self.assertEqual(films_movies["total"], 2)
            self.assertGreaterEqual(len(films_movies["items"][0].get("alternateEditions") or []), 2)

            st, films_clips = self.api_get("/api/films?clipFilter=clips")
            self.assertEqual(st, 200)
            self.assertEqual(films_clips["total"], 1)
            self.assertEqual(films_clips["items"][0]["filename"], "DSC09999.MP4")

            res_id = films_movies["items"][0]["resourceId"]
            st, probe = self.api_get(f"/api/media/probe?id={urllib.parse.quote(res_id)}")
            self.assertEqual(st, 200)
            self.assertTrue(probe["video"])
            self.assertEqual(probe["video"][0]["width"], 320)

            st, thumb_bytes = self.api_get(f"/api/thumb?id={urllib.parse.quote(res_id)}&size=320")
            self.assertEqual(st, 200)
            self.assertTrue(thumb_bytes.startswith(b"\xff\xd8\xff"))

        # Duplicate audit finds the two identical large files
        st, dups = self.api_get("/api/library/duplicates")
        self.assertEqual(st, 200)
        self.assertGreaterEqual(dups["groupCount"], 1)
        self.assertGreater(dups["reclaimableBytes"], 256 * 1024)

    # ------------------------------------------------------------------
    # 4. Real FFmpeg Transcoder + ADR-001 Read-Only Enforcement
    # ------------------------------------------------------------------

    def test_07_real_ffmpeg_transcoder_and_adr001_guard(self):
        if not find_ffmpeg_tool("ffmpeg"):
            self.skipTest("ffmpeg not installed")
        src_mkv = os.path.join(self.media_root, "Movies", "Interstellar", "Interstellar.2014.Directors.Cut.2160p.HDR.mkv")
        self.assertTrue(os.path.isfile(src_mkv))

        # ADR-001 guard: MUST reject writing inside registered library root!
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self.api_post("/api/transcode/jobs", {
                "sourcePath": src_mkv,
                "presetId": "p_remux_mp4",
                "outputDir": os.path.join(self.media_root, "Movies"),
            })
        self.assertEqual(ctx.exception.code, 400)

        # Valid remux to safe export dir
        st, job = self.api_post("/api/transcode/jobs", {
            "sourcePath": src_mkv,
            "presetId": "p_remux_mp4",
            "title": "Test Remux",
        })
        self.assertEqual(st, 200)
        jid = job["id"]

        final_job = None
        for _ in range(60):
            _, jobs = self.api_get("/api/transcode/jobs")
            final_job = next((j for j in jobs if j["id"] == jid), None)
            if final_job and final_job["status"] in ("completed", "failed", "cancelled"):
                break
            time.sleep(0.25)

        self.assertIsNotNone(final_job)
        self.assertEqual(final_job["status"], "completed", f"Transcode failed: {final_job.get('error')}")
        self.assertTrue(os.path.isfile(final_job["outputPath"]))
        self.assertGreater(final_job["outputBytes"], 1000)

    # ------------------------------------------------------------------
    # 5. Network Nodes, Security & Parser Tests
    # ------------------------------------------------------------------

    def test_08_network_nodes_and_security(self):
        # Save & test local directory SMB node
        st, node = self.api_post("/api/network", {
            "type": "smb",
            "name": "Local Test Share",
            "url": self.media_root,
        })
        self.assertEqual(st, 200)
        st, test_res = self.api_post("/api/network/test", {"id": node["id"]})
        self.assertEqual(st, 200)
        self.assertTrue(test_res["ok"])
        self.assertEqual(test_res["status"], "ONLINE")

        # Delete node
        st, _ = self.api_delete(f"/api/network?id={urllib.parse.quote(node['id'])}")
        self.assertEqual(st, 200)

        # Foreign Origin blocked (403)
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self.api_get("/api/status", headers={"Origin": "https://evil.example.com"})
        self.assertEqual(ctx.exception.code, 403)

        # OS reveal blocks arbitrary outside paths (403)
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self.api_post("/api/system/reveal", {"path": r"C:\Windows\System32\cmd.exe"})
        self.assertEqual(ctx.exception.code, 403)

        # XXE NFO refusal (ADR-003)
        xxe_path = os.path.join(TEST_ROOT, "evil.nfo")
        with open(xxe_path, "w", encoding="utf-8") as f:
            f.write('<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///C:/Windows/win.ini">]><movie><title>&xxe;</title></movie>')
        parsed = MediaParser().parse_kodi_nfo(xxe_path)
        self.assertIsNone(parsed["title"])

        # Camera clip heuristic check
        self.assertTrue(is_camera_clip_filename("DSC01234.MP4"))
        self.assertTrue(is_camera_clip_filename("DJI_0045.MOV"))
        self.assertFalse(is_camera_clip_filename("Interstellar.2014.4K.mkv"))

    # ------------------------------------------------------------------
    # 6. v1.3.0 BioCLIP 2+++ Deep Multi-Bird, Burst Consensus, Similar Birds & Few-Shot
    # ------------------------------------------------------------------

    def test_09_v13_deep_multibird_burst_similar_and_fewshot(self):
        clf = srv.classifier
        fdir = srv.FIXTURES_DIR

        # A. Deep 14-view spatial pyramid detects 2 distinct species in 1 composite photo
        canvas = Image.new("RGB", (1600, 900), (50, 85, 50))
        heron = Image.open(os.path.join(fdir, "ICE_0742.jpg")).convert("RGB").resize((520, 420), Image.Resampling.LANCZOS)
        cuckoo = Image.open(os.path.join(fdir, "ICE_0308.jpg")).convert("RGB").resize((460, 460), Image.Resampling.LANCZOS)
        canvas.paste(heron, (40, 220))
        canvas.paste(cuckoo, (1080, 180))
        r_deep = clf.classify(canvas, mode="deep")
        det_species = {d["scientificName"] for d in r_deep["detections"]}
        self.assertGreaterEqual(len(r_deep["detections"]), 2)
        self.assertIn("Ardea cinerea", det_species)
        self.assertIn("Clamator coromandus", det_species)

        # B. Burst consensus + Laplacian sharpness keeper ranking
        sharp = Image.open(os.path.join(fdir, "ICE_9379.jpg")).convert("RGB")
        blur = sharp.filter(ImageFilter.GaussianBlur(radius=6))
        r_burst = clf.classify_burst([blur, sharp])
        self.assertEqual(r_burst["emittedScientificName"], "Terpsiphone incei")
        self.assertEqual(r_burst["bestKeeperIndex"], 1)
        self.assertGreater(r_burst["burstFrames"][1]["sharpnessScore"], r_burst["burstFrames"][0]["sharpnessScore"])

        # C. Burst consensus HTTP endpoint on scanned burst photos
        st, ph = self.api_get("/api/photos?burstOnly=true")
        self.assertEqual(st, 200)
        self.assertGreaterEqual(ph["total"], 2)
        bg_id = ph["items"][0]["burstGroupId"]
        st, burst_resp = self.api_post("/api/analyze/bird/burst", {"burstGroupId": bg_id})
        self.assertEqual(st, 200)
        self.assertEqual(burst_resp["emittedScientificName"], "Ardea cinerea")
        self.assertEqual(len(burst_resp["burstFrames"]), 2)

        # D. Visual similarity search (768D cosine embeddings)
        # Analyze two distinct birds via API to populate bird_embedding table
        all_ph = self.api_get("/api/photos?page=1&pageSize=20")[1]["items"]
        p1 = next(p for p in all_ph if p["filename"] == "DSC0001.jpg")
        p2 = next(p for p in all_ph if p["filename"] == "DSC0002.jpg")
        p3 = next(p for p in all_ph if p["filename"] == "DSC0003.jpg")
        self.api_post("/api/analyze/bird", {"assetId": p1["assetId"], "mode": "fast"})
        self.api_post("/api/analyze/bird", {"assetId": p2["assetId"], "mode": "fast"})
        self.api_post("/api/analyze/bird", {"assetId": p3["assetId"], "mode": "fast"})
        st, sim_hits = self.api_get(f"/api/birds/similar?assetId={urllib.parse.quote(p1['assetId'])}&limit=5")
        self.assertEqual(st, 200)
        self.assertGreaterEqual(len(sim_hits), 1)
        # DSC0002 is an identical copy of DSC0001 so it MUST be #1 with >0.99 cosine similarity!
        self.assertEqual(sim_hits[0]["assetId"], p2["assetId"])
        self.assertGreater(sim_hits[0]["similarity"], 0.98)

        # E. Few-shot personal prototype adaptation boosts tricky ICE_9576.jpg
        r_before = clf.classify(os.path.join(fdir, "ICE_9576.jpg"), mode="smart", use_personal_prototypes=False)
        e1 = clf.classify(os.path.join(fdir, "ICE_9371.jpg"), mode="smart", return_embedding=True)["_embedding"]
        e2 = clf.classify(os.path.join(fdir, "ICE_9379.jpg"), mode="smart", return_embedding=True)["_embedding"]
        clf.update_personal_prototypes({"Terpsiphone incei": [e1, e2]})
        r_after = clf.classify(os.path.join(fdir, "ICE_9576.jpg"), mode="smart", use_personal_prototypes=True)
        self.assertEqual(r_after["emittedState"], "SPECIES_CANDIDATE")
        self.assertTrue(r_after["personalPrototypeBoosted"])
        self.assertGreater(r_after["rawTop1Confidence"], r_before["rawTop1Confidence"] + 0.25)
        # Reset personal prototypes cleanly so test state stays isolated
        clf.update_personal_prototypes({})

    # ------------------------------------------------------------------
    # 7. v1.3.0 Batch Curation, Collection Export (ADR-001), Sharpness & Quote FTS
    # ------------------------------------------------------------------

    def test_10_v13_batch_curation_collections_export_sharpness_and_quotes(self):
        all_ph = self.api_get("/api/photos?page=1&pageSize=20")[1]["items"]
        target_ids = [p["assetId"] for p in all_ph[:3]]

        # Create collection + batch curate (favorite + rating + tag + add to collection)
        st, col = self.api_post("/api/collections", {"name": "湿地精选", "description": "Test album"})
        self.assertEqual(st, 200)
        st, bres = self.api_post("/api/curation/batch", {
            "assetIds": target_ids,
            "favorite": True,
            "rating": 4,
            "addTags": ["精选集"],
            "collectionId": col["id"],
        })
        self.assertEqual(st, 200)
        self.assertEqual(bres["updatedCount"], 3)

        # Verify collection filter returns all 3 items with collectionIds attached
        st, col_ph = self.api_get(f"/api/photos?collectionId={urllib.parse.quote(col['id'])}")
        self.assertEqual(st, 200)
        self.assertEqual(col_ph["total"], 3)
        self.assertIn(col["id"], col_ph["items"][0].get("collectionIds") or [])

        # Export collection safely under catalog exports/ (ADR-001 read-only on source)
        st, exp = self.api_post("/api/collections/export", {"collectionId": col["id"]})
        self.assertEqual(st, 200)
        self.assertEqual(exp["exportedCount"], 3)
        self.assertTrue(os.path.isdir(exp["outputDir"]))
        self.assertTrue(os.path.normcase(exp["outputDir"]).startswith(os.path.normcase(TEST_CATALOG_DIR)))
        self.assertGreaterEqual(len(os.listdir(exp["outputDir"])), 3)

        # Laplacian focus sharpness endpoint (real bird photo > 10.0 vs flat solid image ~ 0.0)
        real_bird_ph = next(p for p in all_ph if p["filename"] == "DSC0001.jpg")
        st, sh = self.api_get(f"/api/photos/sharpness?id={urllib.parse.quote(real_bird_ph['resourceId'])}")
        self.assertEqual(st, 200)
        self.assertGreater(sh["sharpnessScore"], 10.0)

        # Full-library FTS5 subtitle search with resourceId enrichment
        if find_ffmpeg_tool("ffmpeg"):
            st, qhits = self.api_get("/api/search?q=gentle&kind=quote&limit=50")
            self.assertEqual(st, 200)
            self.assertGreaterEqual(len(qhits), 1)
            self.assertTrue(qhits[0].get("resourceId"))

        # Taxonomy protection filter endpoint
        st, cn1_api = self.api_get("/api/birds/taxonomy?protection=CN-I")
        self.assertEqual(st, 200)
        self.assertGreaterEqual(len(cn1_api), 8)
        self.assertTrue(all(x["protectionLevel"] == "CN-I" for x in cn1_api))

        # Fine-grained GPS map points endpoint (returns real geotagged photos or sample East Asia spots)
        st, map_pts = self.api_get("/api/map/points")
        self.assertEqual(st, 200)
        self.assertGreaterEqual(len(map_pts["points"]), 1)
        self.assertIn("lat", map_pts["points"][0])
        self.assertIn("lng", map_pts["points"][0])

    # ------------------------------------------------------------------
    # 8. v1.4.0 Offline Geocoder, GPX/KML, Timeline, Telephoto, dHash, Incremental, Backup
    # ------------------------------------------------------------------

    def test_11_v14_geocoder_gpx_timeline_telephoto_dhash_incremental_backup(self):
        import zipfile

        # A. Offline reverse geocoder (cities + famous East Asian birding wetlands + international)
        sh = reverse_geocode(31.2304, 121.4737)
        self.assertEqual(sh["cityZH"], "上海")
        self.assertEqual(sh["countryZH"], "中国")

        dt = reverse_geocode(31.5167, 121.9500)
        self.assertTrue(dt["isWetland"])
        self.assertIn("崇明东滩", dt["placeZH"])

        tk = reverse_geocode(35.6762, 139.6503)
        self.assertEqual(tk["cityZH"], "东京")
        self.assertEqual(tk["countryZH"], "日本")

        # B. Enriched /api/map/points + GPX & KML Track Export
        st, map_pts = self.api_get("/api/map/points")
        self.assertEqual(st, 200)
        self.assertGreaterEqual(map_pts["countriesCount"], 1)
        self.assertGreaterEqual(map_pts["citiesCount"], 1)
        self.assertTrue(map_pts["points"][0].get("cityZH"))

        st, gpx_raw = self.api_get("/api/map/export?format=gpx")
        self.assertEqual(st, 200)
        gpx_txt = gpx_raw.decode("utf-8")
        self.assertIn("<gpx ", gpx_txt)
        self.assertIn("<wpt ", gpx_txt)

        st, kml_raw = self.api_get("/api/map/export?format=kml")
        self.assertEqual(st, 200)
        kml_txt = kml_raw.decode("utf-8")
        self.assertIn("<kml ", kml_txt)
        self.assertIn("<Placemark>", kml_txt)

        # C. Year x Month Timeline + On This Day Memories
        st, tl = self.api_get("/api/photos/timeline")
        self.assertEqual(st, 200)
        self.assertIn("years", tl)
        self.assertGreaterEqual(len(tl["years"]), 1)

        st, otd = self.api_get("/api/photos/on-this-day")
        self.assertEqual(st, 200)
        self.assertIn("month", otd)
        self.assertIn("years", otd)

        # D. Smart Telephoto Batch Pre-Filter Preview + eBird Record Format CSV Export
        st, prev_all = self.api_get("/api/birds/batch/preview?reanalyze=true")
        self.assertEqual(st, 200)
        self.assertGreaterEqual(prev_all["matchingCount"], 3)
        st, prev_tele = self.api_get("/api/birds/batch/preview?reanalyze=true&minFocalLength=200")
        self.assertEqual(st, 200)
        self.assertLessEqual(prev_tele["matchingCount"], prev_all["matchingCount"])
        self.assertEqual(prev_tele["matchingCount"] + prev_tele["skippedCount"], prev_tele["libraryTotal"])

        st, ebird_raw = self.api_get("/api/birds/export?format=ebird")
        self.assertEqual(st, 200)
        ebird_txt = ebird_raw.decode("utf-8")
        # Official eBird Record Format CSV has 19 columns and no header row
        import csv as _csv
        rows = list(_csv.reader(io.StringIO(ebird_txt)))
        self.assertGreaterEqual(len(rows), 2)
        self.assertEqual(len(rows[0]), 19)
        self.assertIn("Grey Heron,Ardea,cinerea", ebird_txt)

        # E. Perceptual dHash Visual Similarity & Sharpness Keeper
        st, sim = self.api_get("/api/library/similar-photos?maxHamming=6&maxScan=100")
        self.assertEqual(st, 200)
        self.assertGreaterEqual(sim["groupCount"], 1)
        g0 = sim["groups"][0]
        self.assertGreaterEqual(g0["count"], 2)
        self.assertTrue(g0["items"][0]["isSharpest"])
        self.assertGreaterEqual(g0["items"][0]["similarityPct"], 95.0)
        all_sim_names = {it["filename"] for g in sim["groups"] for it in g["items"]}
        self.assertIn("DSC0001.jpg", all_sim_names)
        self.assertIn("DSC0002.jpg", all_sim_names)

        # F. Directory-mtime Incremental Fast Rescan
        st, roots = self.api_get("/api/roots")
        self.assertEqual(st, 200)
        root_id = roots[0]["id"]
        before_photos = self.api_get("/api/photos?page=1&pageSize=10")[1]["total"]
        st, _ = self.api_post("/api/roots/rescan", {"id": root_id, "forceFull": False})
        self.assertEqual(st, 200)
        for _ in range(100):
            _, sc = self.api_get("/api/scan/status")
            if sc["state"] == "idle" and not sc["queued"]:
                break
            time.sleep(0.1)
        _, roots_after = self.api_get("/api/roots")
        summary = roots_after[0]["lastScanSummary"]
        self.assertTrue(summary.get("incremental"), f"Expected incremental fast rescan, got: {summary}")
        self.assertGreaterEqual(summary.get("skippedDirs", 0), 1)
        after_photos = self.api_get("/api/photos?page=1&pageSize=10")[1]["total"]
        self.assertEqual(after_photos, before_photos)

        # G. Online SQLite Catalog Backup ZIP
        st, bk_resp = self.api_post("/api/catalog/backup", {})
        self.assertEqual(st, 200)
        bk = bk_resp["backup"]
        self.assertTrue(os.path.isfile(bk["path"]))
        with zipfile.ZipFile(bk["path"], "r") as zf:
            self.assertIn("localshelf_catalog.sqlite", zf.namelist())
        st, bk_list = self.api_get("/api/catalog/backups")
        self.assertEqual(st, 200)
        self.assertTrue(any(b["filename"] == bk["filename"] for b in bk_list))

        # H. Geo-Temporal Migration & Protection Advisory
        adv_unusual = build_geo_temporal_advisory("Terpsiphone incei", lat=31.2, month=1, place_zh="上海")
        self.assertIsNotNone(adv_unusual)
        self.assertEqual(adv_unusual["rarity"], "unusual")
        adv_cn1 = build_geo_temporal_advisory("Grus japonensis", lat=33.5, month=12, place_zh="盐城珍禽保护区")
        self.assertIsNotNone(adv_cn1)
        self.assertEqual(adv_cn1["rarity"], "rare_protected")
        self.assertIn("国家一级", adv_cn1["message"])

        # I. Embedded MKV Soft-Subtitle Extraction to WebVTT (if ffmpeg present)
        ffmpeg = find_ffmpeg_tool("ffmpeg")
        if ffmpeg:
            src_mp4 = os.path.join(self.media_root, "Movies", "Interstellar", "Interstellar.2014.Theatrical.1080p.mp4")
            src_srt = os.path.join(self.media_root, "Movies", "Interstellar", "Interstellar.2014.Theatrical.1080p.srt")
            emb_mkv = os.path.join(TEST_ROOT, "embedded_sub_test.mkv")
            subprocess.check_call([
                ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
                "-i", src_mp4, "-i", src_srt,
                "-c:v", "copy", "-c:a", "copy", "-c:s", "srt", emb_mkv,
            ], creationflags=srv.SUBPROCESS_FLAGS)
            vtt = extract_embedded_subtitle_vtt(emb_mkv, 0, srv.subcache_dir, "test_emb_sub")
            self.assertIsNotNone(vtt)
            self.assertIn("WEBVTT", vtt)
            self.assertIn("good night", vtt)

    # ------------------------------------------------------------------
    # 9. v1.4.0 Complete Plan: BirdReport CSV, Live Online Restore, MKV FTS & Detector Hook
    # ------------------------------------------------------------------

    def test_12_v14_birdreport_online_restore_mkv_fts_and_detector_hook(self):
        # A. Status exposes two-stage detector metadata
        st, status = self.api_get("/api/status")
        self.assertEqual(st, 200)
        self.assertEqual(status["version"], "1.4.0")
        self.assertIn("birdDetectorMode", status)
        self.assertIn("hasExternalDetector", status)

        # B. China BirdReport (中国观鸟记录中心 birdreport.cn) CSV export
        st, br_raw = self.api_get("/api/birds/export?format=birdreport")
        self.assertEqual(st, 200)
        br_txt = br_raw.decode("utf-8-sig")
        self.assertIn("记录日期,开始时间,地点名称", br_txt)
        self.assertIn("国家保护级别", br_txt)
        self.assertIn("苍鹭", br_txt)

        # C. Resumable batch preview reports alreadyAnalyzedCount
        st, prev_res = self.api_get("/api/birds/batch/preview")
        self.assertEqual(st, 200)
        self.assertIn("alreadyAnalyzedCount", prev_res)
        self.assertGreaterEqual(prev_res["alreadyAnalyzedCount"], 1)

        # D. Online SQLite Backup & Live Integrity-Checked Restore (with automatic pre-restore safety backup)
        all_ph = self.api_get("/api/photos?page=1&pageSize=10")[1]["items"]
        target_aid = all_ph[0]["assetId"]
        self.api_post("/api/curation", {"assetId": target_aid, "notes": "BEFORE_BACKUP_STATE"})
        st, bk1 = self.api_post("/api/catalog/backup", {})
        self.assertEqual(st, 200)
        bk_name = bk1["backup"]["filename"]

        # Mutate state after backup
        self.api_post("/api/curation", {"assetId": target_aid, "notes": "MUTATED_AFTER_BACKUP"})
        after_mut = next(p for p in self.api_get("/api/photos?page=1&pageSize=10")[1]["items"] if p["assetId"] == target_aid)
        self.assertEqual(after_mut.get("notes"), "MUTATED_AFTER_BACKUP")

        # Reject path traversal attempt (400)
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            self.api_post("/api/catalog/restore", {"filename": "../evil.zip"})
        self.assertEqual(ctx.exception.code, 400)

        # Perform live online restore & confirm rollback + automatic safety snapshot
        st, rest = self.api_post("/api/catalog/restore", {"filename": bk_name})
        self.assertEqual(st, 200)
        self.assertEqual(rest["status"], "RESTORED")
        self.assertTrue(rest["safetyBackup"]["filename"].startswith("localshelf_pre_restore_"))
        self.assertTrue(os.path.isfile(rest["safetyBackup"]["path"]))
        after_rest = next(p for p in self.api_get("/api/photos?page=1&pageSize=10")[1]["items"] if p["assetId"] == target_aid)
        self.assertEqual(after_rest.get("notes"), "BEFORE_BACKUP_STATE")

        # E. Embedded MKV Soft-Subtitle Extraction & FTS5 Quote Indexing
        ffmpeg = find_ffmpeg_tool("ffmpeg")
        if ffmpeg:
            src_mp4 = os.path.join(self.media_root, "Movies", "Interstellar", "Interstellar.2014.Theatrical.1080p.mp4")
            emb_srt = os.path.join(TEST_ROOT, "emb_fts.srt")
            with open(emb_srt, "w", encoding="utf-8") as f:
                f.write("1\n00:00:00,100 --> 00:00:01,500\nMankind was born on Earth 星际穿越内封字幕测试\n\n")
            emb_mkv = os.path.join(self.media_root, "Movies", "Interstellar", "EmbeddedSubTest.mkv")
            subprocess.check_call([
                ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
                "-i", src_mp4, "-i", emb_srt,
                "-c:v", "copy", "-c:a", "copy", "-c:s", "srt", emb_mkv,
            ], creationflags=srv.SUBPROCESS_FLAGS)
            # Register synthetic resource in catalog DB & test POST /api/subtitles/index-embedded
            films = self.api_get("/api/films?page=1&pageSize=10")[1]["items"]
            f0 = films[0]
            emb_res_id = srv.resource_id(emb_mkv)
            srv.catalog_db.insert_resource(emb_res_id, f0["assetId"], emb_mkv, "primaryOriginal", os.path.getsize(emb_mkv))
            st, idx_res = self.api_post("/api/subtitles/index-embedded", {
                "assetId": f0["assetId"],
                "resourceId": emb_res_id,
                "stream": 0,
            })
            self.assertEqual(st, 200)
            self.assertGreaterEqual(idx_res["cuesIndexed"], 1)
            st, qhits = self.api_get("/api/search?q=Mankind&kind=quote&limit=20")
            self.assertEqual(st, 200)
            self.assertTrue(any("Mankind" in (h.get("snippet") or "") and h.get("resourceId") for h in qhits))


if __name__ == "__main__":
    unittest.main(verbosity=2)
