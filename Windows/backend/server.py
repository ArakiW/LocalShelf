#!/usr/bin/env python3
"""
Windows/backend/server.py

Local Loopback REST API Server for LocalShelf Windows (v1.2.0).
Zero external pip networking dependencies (uses standard library http.server).
Runs strictly on 127.0.0.1:48201 for secure communication with Electron/browser frontend.
"""

import io
import os
import re
import csv
import sys
import json
import time
import platform

if sys.platform == "win32" and hasattr(platform, "_wmi"):
    platform._wmi = None
import base64
import shutil
import hashlib
import mimetypes
import threading
import subprocess
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from collections import Counter, defaultdict
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, SCRIPT_DIR)

from PIL import Image

from models.bioclip2_onnx import (
    BioCLIP2ONNXClassifier, TAXONOMY_LIST, TAXONOMY_BY_SCI, search_taxonomy,
    get_taxon_info, estimate_sharpness, build_geo_temporal_advisory,
)
from core.storage import WindowsStorageManager
from core.database import CatalogDatabase
from core.photo_pairing import PhotoPairingEngine, RAW_EXTENSIONS, IMAGE_EXTENSIONS
from core.media_parser import MediaParser
from core.library_scanner import (
    LibraryScanner, stable_id, resource_id, media_url, thumb_url,
    make_thumbnail, open_image_any, fmt_timestamp, probe_media_file,
    is_camera_clip_filename, edition_group_key, SUBPROCESS_FLAGS,
    extract_embedded_subtitle_vtt,
)
from core.sample_library import get_sample_library
from core.transcoder import HardwareTranscoder
from core.network_nodes import NetworkNodeManager
from core.geocoder import reverse_geocode
from core.visual_dedup import find_visual_similar_photos

VERSION = "1.4.0"
FIXTURES_DIR = os.path.join(SCRIPT_DIR, "fixtures")

# Allow isolated catalog directory for automated testing via LOCALSHELF_CATALOG_DIR
_env_catalog_dir = os.environ.get("LOCALSHELF_CATALOG_DIR") or None
storage_mgr = WindowsStorageManager(catalog_dir=_env_catalog_dir)
db_path = os.path.join(storage_mgr.catalog_dir, "localshelf_catalog.sqlite")
thumb_dir = os.path.join(storage_mgr.catalog_dir, "thumbs")
upload_dir = os.path.join(storage_mgr.catalog_dir, "uploads")
subcache_dir = os.path.join(storage_mgr.catalog_dir, "subcache")
backup_dir = os.path.join(storage_mgr.catalog_dir, "backups")
catalog_db = CatalogDatabase(db_path)
photo_engine = PhotoPairingEngine()
media_parser = MediaParser()
scanner = LibraryScanner(catalog_db, storage_mgr.catalog_dir, media_parser)
transcoder = HardwareTranscoder(catalog_db, storage_mgr.catalog_dir)
network_mgr = NetworkNodeManager(catalog_db)

# Version-keyed hot caches for 70k+ photo responsiveness (<15ms queries)
_cache_lock = threading.Lock()
_facets_cache = {"key": None, "data": None}
_geo_cache = {"key": None, "data": None}
_timeline_cache = {"key": None, "data": None}

classifier = None
classifier_error = None
classifier_lock = threading.Lock()
def refresh_personal_prototypes():
    if not classifier:
        return 0
    try:
        grouped = catalog_db.get_confirmed_species_embeddings()
        with classifier_lock:
            classifier.update_personal_prototypes(grouped)
        return classifier.personal_prototype_count
    except Exception:
        return 0


try:
    classifier = BioCLIP2ONNXClassifier()
    refresh_personal_prototypes()
except Exception as e:
    classifier_error = str(e)
    print(f"Warning: BioCLIP 2 classifier failed to initialize: {e}")

for ext, mime in (
    (".mkv", "video/x-matroska"), (".flac", "audio/flac"), (".m4a", "audio/mp4"),
    (".opus", "audio/ogg"), (".webm", "video/webm"), (".m4v", "video/mp4"),
    (".ts", "video/mp2t"), (".heic", "image/heic"), (".webp", "image/webp"),
):
    mimetypes.add_type(mime, ext)

ALLOWED_ORIGIN_RE = re.compile(r"^(null|file://.*|https?://(localhost|127\.0\.0\.1)(:\d+)?)$")


# ----------------------------------------------------------------------
# External Player Discovery & Safe OS Launchers (ADR-001 Read-Only)
# ----------------------------------------------------------------------

def discover_external_players():
    players = [{"id": "default", "name": "Windows Default App", "path": None, "supportsSeek": False}]
    candidates = [
        ("mpv", "mpv Player", ["mpv", r"C:\Program Files\mpv\mpv.exe", r"C:\mpv\mpv.exe",
                               os.path.join(os.environ.get("LOCALAPPDATA", ""), r"Microsoft\WinGet\Links\mpv.exe")], True),
        ("vlc", "VLC Media Player", ["vlc", r"C:\Program Files\VideoLAN\VLC\vlc.exe", r"C:\Program Files (x86)\VideoLAN\VLC\vlc.exe"], True),
        ("potplayer", "PotPlayer", [r"C:\Program Files\DAUM\PotPlayer\PotPlayerMini64.exe",
                                    r"C:\Program Files (x86)\DAUM\PotPlayer\PotPlayerMini.exe"], False),
        ("mpc", "MPC-HC / MPC-BE", [r"C:\Program Files\MPC-HC\mpc-hc64.exe",
                                    r"C:\Program Files\MPC-BE x64\mpc-be64.exe"], False),
    ]
    for pid, name, paths, seeks in candidates:
        found = None
        for p in paths:
            if not p:
                continue
            if os.path.sep not in p and "/" not in p:
                w = shutil.which(p)
                if w:
                    found = w
                    break
            elif os.path.isfile(p):
                found = p
                break
        if found:
            players.append({"id": pid, "name": name, "path": found, "supportsSeek": seeks})
    return players


def _is_path_allowed_for_os_action(target_path: str) -> bool:
    """Strictly allow OS reveal/open ONLY on files inside registered roots, catalog exports/uploads, or bundled fixtures."""
    norm = os.path.normcase(os.path.abspath(target_path))
    allowed_prefixes = [
        os.path.normcase(os.path.abspath(storage_mgr.catalog_dir)),
        os.path.normcase(os.path.abspath(FIXTURES_DIR)),
    ]
    for r in catalog_db.list_roots():
        allowed_prefixes.append(os.path.normcase(os.path.abspath(r["path"])))
    for prefix in allowed_prefixes:
        p = prefix.rstrip("\\/") + os.sep
        if norm == prefix.rstrip("\\/") or norm.startswith(p):
            return True
    return False


# ----------------------------------------------------------------------
# Bundled sample photos (the regression fixtures)
# ----------------------------------------------------------------------

def register_fixture_photos():
    if not os.path.isdir(FIXTURES_DIR):
        return []
    paths = [
        os.path.join(FIXTURES_DIR, f) for f in sorted(os.listdir(FIXTURES_DIR))
        if os.path.splitext(f)[1].lower() in IMAGE_EXTENSIONS | RAW_EXTENSIONS
    ]
    paths.sort(key=lambda p: (" " in os.path.basename(p) or "_thumb" in p or "_crop" in p, p))
    out = []
    for p in photo_engine.pair_directory_files(paths):
        primary = p["primaryPath"]
        asset_id = stable_id("sample_photo", primary)
        res = resource_id(primary)
        meta = p["metadata"]
        catalog_db.insert_asset(asset_id, "photo", os.path.basename(primary), p["creationDate"], None)
        catalog_db.insert_resource(res, asset_id, primary, "primaryOriginal", os.path.getsize(primary))
        out.append({
            "assetId": asset_id,
            "title": os.path.splitext(os.path.basename(primary))[0],
            "filename": os.path.basename(primary),
            "folder": "Bundled samples",
            "folderPath": FIXTURES_DIR,
            "camera": meta.get("cameraModel"),
            "lens": meta.get("lensModel"),
            "iso": meta.get("iso"),
            "aperture": f"f/{meta['aperture']:.1f}" if meta.get("aperture") else None,
            "shutter": meta.get("shutterSpeed"),
            "focalLength": meta.get("focalLength"),
            "width": meta.get("width"),
            "height": meta.get("height"),
            "sizeBytes": os.path.getsize(primary),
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
        })
    return out


try:
    FIXTURE_PHOTOS = register_fixture_photos()
except Exception as e:
    FIXTURE_PHOTOS = []
    print(f"Warning: could not register bundled sample photos: {e}")


# ----------------------------------------------------------------------
# Enrichment, Pagination & Filtering Helpers
# ----------------------------------------------------------------------

def enrich_photo(p, observations, curations, memberships=None):
    aid = p.get("assetId")
    obs = observations.get(aid)
    if obs:
        tax = TAXONOMY_BY_SCI.get(obs["scientificName"], {})
        p["species"] = obs["scientificName"]
        p["speciesZH"] = obs["commonNameZH"] or tax.get("commonNameZH") or obs["scientificName"]
        p["speciesEN"] = obs["commonNameEN"] or tax.get("commonNameEN") or obs["scientificName"]
        p["birdFamily"] = obs.get("family") or tax.get("family")
        p["birdFamilyZH"] = obs.get("familyZH") or tax.get("familyZH")
        p["protectionLevel"] = tax.get("protectionLevel")
        p["protectionZH"] = tax.get("protectionZH")
        p["birdState"] = obs["state"]
        p["confidence"] = obs["confidence"]
        p["birdConfirmed"] = obs["confirmed"]
        p["birdNotes"] = obs.get("notes") or ""
        p["birdCrop"] = obs.get("crop")
        p["birdTier"] = obs.get("confidenceTier")
    cur = curations.get(aid)
    if cur:
        p["userRating"] = cur["rating"]
        p["favorite"] = cur["favorite"]
        p["tags"] = cur["tags"]
        p["notes"] = cur["notes"]
    else:
        p.setdefault("userRating", 0)
        p.setdefault("favorite", False)
        p.setdefault("tags", [])
        p.setdefault("notes", "")
    if memberships is not None:
        p["collectionIds"] = memberships.get(aid, [])
    return p


def enrich_film(f, curations, playback_states, edition_map=None, memberships=None):
    aid = f.get("assetId")
    # Backward compatibility for catalogs scanned before v1.2
    if "isCameraClip" not in f:
        f["isCameraClip"] = is_camera_clip_filename(f.get("filename") or f.get("title") or "")
    if not f.get("poster") and f.get("resourceId"):
        f["poster"] = thumb_url(f["resourceId"], 480)
    if not f.get("editionGroupKey"):
        f["editionGroupKey"] = edition_group_key(f.get("title") or "", f.get("year"))
    if not f.get("folder") and f.get("folderPath"):
        f["folder"] = os.path.basename(f["folderPath"].rstrip("\\/"))

    cur = curations.get(aid)
    if cur:
        f["userRating"] = cur["rating"]
        f["favorite"] = cur["favorite"]
        f["tags"] = cur["tags"]
        f["notes"] = cur["notes"]
        f["watched"] = cur["watched"]
    else:
        f.setdefault("userRating", 0)
        f.setdefault("favorite", False)
        f.setdefault("tags", [])
        f.setdefault("notes", "")
        f.setdefault("watched", False)

    res_id = f.get("resourceId")
    if res_id and res_id in playback_states:
        f["resumeTimeSeconds"] = playback_states[res_id]

    if memberships is not None:
        f["collectionIds"] = memberships.get(aid, [])

    if edition_map is not None:
        gkey = f.get("editionGroupKey")
        sibs = edition_map.get(gkey) if gkey else None
        if sibs and len(sibs) > 1:
            f["alternateEditions"] = [
                {
                    "assetId": s["assetId"],
                    "resourceId": s.get("resourceId"),
                    "edition": s.get("edition"),
                    "quality": s.get("quality"),
                    "hdr": s.get("hdr"),
                    "container": s.get("container"),
                    "filename": s.get("filename"),
                }
                for s in sibs
            ]
    return f


def attach_birds(photos, observations, curations=None):
    curations = curations or {}
    for p in photos:
        enrich_photo(p, observations, curations)
    return photos


def build_travel_pins(photos, birds_only=False):
    clusters = defaultdict(list)
    for p in photos:
        if p.get("lat") is None or p.get("lng") is None:
            continue
        if birds_only and not p.get("species"):
            continue
        clusters[(round(p["lat"] * 4) / 4, round(p["lng"] * 4) / 4)].append(p)
    pins = []
    for key, items in clusters.items():
        lat = sum(i["lat"] for i in items) / len(items)
        lng = sum(i["lng"] for i in items) / len(items)
        folder = Counter(i.get("folder") or "" for i in items).most_common(1)[0][0]
        dates = sorted(i["takenAt"] for i in items if i.get("takenAt"))
        span = ""
        if dates:
            a, b = time.strftime("%Y-%m-%d", time.localtime(dates[0])), time.strftime("%Y-%m-%d", time.localtime(dates[-1]))
            span = a if a == b else f"{a} → {b}"
        species_counts = Counter(
            f"{i.get('speciesZH') or i.get('species')}" for i in items if i.get("species")
        )
        pins.append({
            "id": f"pin_{'bird_' if birds_only else ''}{key[0]}_{key[1]}",
            "name": folder or f"{lat:.2f}, {lng:.2f}",
            "country": f"{abs(lat):.3f}°{'N' if lat >= 0 else 'S'}, {abs(lng):.3f}°{'E' if lng >= 0 else 'W'}",
            "flag": "🐦" if birds_only else "📍",
            "lat": round(lat, 5),
            "lng": round(lng, 5),
            "photoCount": len(items),
            "birdCount": sum(1 for i in items if i.get("species")),
            "topSpecies": [{"name": sp, "count": cnt} for sp, cnt in species_counts.most_common(5)],
            "highlight": span,
            "photos": [
                {
                    "assetId": i["assetId"],
                    "thumbUrl": i["thumbUrl"],
                    "title": i["title"],
                    "speciesZH": i.get("speciesZH"),
                }
                for i in items[:16]
            ],
        })
    pins.sort(key=lambda p: -p["photoCount"])
    return pins


def _get_geo_photos_base():
    """Caches geotagged photos + offline reverse geocoding keyed by payload version (<2ms on 71k photos!)."""
    ver = catalog_db.get_versions()["payload"]
    with _cache_lock:
        if _geo_cache["key"] == ver and _geo_cache["data"] is not None:
            return _geo_cache["data"]

    real_photos, _ = catalog_db.get_payloads_readonly("photo")
    geo_base = []
    for p in real_photos:
        lat, lng = p.get("lat"), p.get("lng")
        if lat is None or lng is None:
            continue
        try:
            lat_f, lng_f = float(lat), float(lng)
        except (TypeError, ValueError):
            continue
        if not (-90.0 <= lat_f <= 90.0 and -180.0 <= lng_f <= 180.0) or (abs(lat_f) < 1e-5 and abs(lng_f) < 1e-5):
            continue
        geo = reverse_geocode(lat_f, lng_f)
        yr = ""
        if p.get("takenAt"):
            try:
                yr = time.strftime("%Y", time.localtime(p["takenAt"]))
            except Exception:
                yr = ""
        t_url = p.get("thumbUrl")
        if t_url and "size=" in t_url:
            t_url = re.sub(r"size=\d+", "size=240", t_url)
        geo_base.append({
            "assetId": p["assetId"],
            "resourceId": p.get("resourceId"),
            "lat": round(lat_f, 6),
            "lng": round(lng_f, 6),
            "takenAt": p.get("takenAt"),
            "year": yr,
            "title": p.get("title") or p.get("filename") or p["assetId"],
            "filename": p.get("filename") or "",
            "folder": p.get("folder") or "",
            "camera": p.get("camera"),
            "lens": p.get("lens"),
            "thumbUrl": t_url,
            "url": p.get("url"),
            "cityZH": geo["cityZH"],
            "regionZH": geo["regionZH"],
            "countryZH": geo["countryZH"],
            "countryCode": geo["countryCode"],
            "flag": geo["flag"],
            "placeZH": geo["placeZH"],
            "isWetland": geo["isWetland"],
        })

    is_sample = False
    if not geo_base:
        is_sample = True
        sample_spots = [
            ("上海·崇明东滩湿地", 31.5194, 121.9642, "ICE_0742.jpg", "Ardea cinerea", "苍鹭", 1712300000),
            ("上海·世纪公园林地", 31.2156, 121.5518, "ICE_9379.jpg", "Terpsiphone incei", "寿带", 1715800000),
            ("杭州·西湖孤山观鸟点", 30.2531, 120.1419, "ICE_9631.jpg", "Oriolus chinensis", "黑枕黄鹂", 1717200000),
            ("北京·颐和园昆明湖", 39.9999, 116.2755, "ICE_0308.jpg", "Clamator coromandus", "红翅凤头鹃", 1720100000),
            ("江西·鄱阳湖湿地保护区", 29.1560, 116.2890, "ICE_0590.jpg", "Phylloscopus proregulus", "黄腰柳莺", 1731500000),
            ("东京·明治神宫御苑", 35.6764, 139.6993, "ICE_8772.jpg", "Cyanoptila cyanomelana", "白腹蓝鹟", 1738900000),
            ("富士山·河口湖畔", 35.5171, 138.7518, "ICE_0096.jpg", "Dicrurus leucophaeus", "灰卷尾", 1739200000),
        ]
        by_fn = {p.get("filename"): p for p in FIXTURE_PHOTOS}
        for loc_name, lat_v, lng_v, fn, sci, zh, ts in sample_spots:
            fx = by_fn.get(fn)
            tax = TAXONOMY_BY_SCI.get(sci, {})
            geo = reverse_geocode(lat_v, lng_v)
            geo_base.append({
                "assetId": fx["assetId"] if fx else f"sample_map_{fn}",
                "resourceId": fx.get("resourceId") if fx else None,
                "lat": lat_v,
                "lng": lng_v,
                "takenAt": ts,
                "year": time.strftime("%Y", time.localtime(ts)),
                "title": f"{loc_name} · {zh}",
                "filename": fn,
                "folder": loc_name,
                "camera": fx.get("camera") if fx else "Sample Mirrorless Camera",
                "lens": fx.get("lens") if fx else "NIKKOR Z 600mm",
                "thumbUrl": fx.get("thumbUrl") if fx else None,
                "url": fx.get("url") if fx else None,
                "cityZH": geo["cityZH"],
                "regionZH": geo["regionZH"],
                "countryZH": geo["countryZH"],
                "countryCode": geo["countryCode"],
                "flag": geo["flag"],
                "placeZH": geo["placeZH"],
                "isWetland": geo["isWetland"],
                "_sampleSpecies": sci,
                "_sampleSpeciesZH": zh,
                "_sampleTax": tax,
            })

    result = (geo_base, is_sample)
    with _cache_lock:
        _geo_cache["key"] = ver
        _geo_cache["data"] = result
    return result


def query_map_points(q_params):
    """Returns exact WGS-84 GPS photo records enriched with offline Chinese city/wetland geocoding."""
    birds_only = q_params.get("birdsOnly") == "true"
    species_f = (q_params.get("species") or "").strip().lower()
    year_f = (q_params.get("year") or "").strip()
    folder_f = (q_params.get("folder") or "").strip()
    country_f = (q_params.get("countryZH") or "").strip()
    city_f = (q_params.get("cityZH") or "").strip()
    fav_only = q_params.get("favorite") == "true"
    q_text = (q_params.get("q") or "").strip().lower()

    geo_base, is_sample = _get_geo_photos_base()
    observations = catalog_db.get_bird_observations()
    curations = catalog_db.get_all_curations()

    years_c = Counter()
    species_c = Counter()
    folders_c = Counter()
    countries_c = Counter()
    cities_c = Counter()
    wetland_names = set()
    bird_total = 0

    points = []
    for base in geo_base:
        aid = base["assetId"]
        obs = observations.get(aid)
        sci = obs["scientificName"] if obs else base.get("_sampleSpecies")
        tax = TAXONOMY_BY_SCI.get(sci, {}) if sci else (base.get("_sampleTax") or {})
        sp_zh = (obs.get("commonNameZH") if obs else base.get("_sampleSpeciesZH")) or tax.get("commonNameZH")
        cur = curations.get(aid)
        is_fav = bool(cur.get("favorite")) if cur else False

        if base["year"]:
            years_c[base["year"]] += 1
        if base["folder"]:
            folders_c[base["folder"]] += 1
        if base["countryZH"]:
            countries_c[(base["countryZH"], base["flag"])] += 1
        if base["cityZH"]:
            cities_c[(base["cityZH"], base["countryZH"], base["flag"])] += 1
        if base["isWetland"]:
            wetland_names.add(base["cityZH"])
        if sci:
            bird_total += 1
            species_c[(sci, sp_zh or sci)] += 1

        if birds_only and not sci:
            continue
        if species_f and (sci or "").lower() != species_f:
            continue
        if folder_f and base["folder"] != folder_f:
            continue
        if country_f and base["countryZH"] != country_f:
            continue
        if city_f and base["cityZH"] != city_f:
            continue
        if fav_only and not is_fav:
            continue
        if year_f and base["year"] != year_f:
            continue
        if q_text:
            hay = " ".join(str(x) for x in [
                base["title"], base["filename"], base["folder"], base["camera"],
                base["cityZH"], base["countryZH"], base["regionZH"],
                sci, sp_zh, tax.get("commonNameEN"), tax.get("familyZH"),
            ] if x).lower()
            if q_text not in hay:
                continue

        points.append({
            "assetId": aid,
            "resourceId": base["resourceId"],
            "lat": base["lat"],
            "lng": base["lng"],
            "takenAt": base["takenAt"],
            "title": base["title"],
            "filename": base["filename"],
            "folder": base["folder"],
            "camera": base["camera"],
            "lens": base["lens"],
            "thumbUrl": base["thumbUrl"],
            "url": base["url"],
            "cityZH": base["cityZH"],
            "regionZH": base["regionZH"],
            "countryZH": base["countryZH"],
            "countryCode": base["countryCode"],
            "flag": base["flag"],
            "placeZH": base["placeZH"],
            "isWetland": base["isWetland"],
            "species": sci,
            "speciesZH": sp_zh,
            "birdFamilyZH": (obs.get("familyZH") if obs else None) or tax.get("familyZH"),
            "protectionLevel": tax.get("protectionLevel") if sci else None,
            "protectionZH": tax.get("protectionZH") if sci else None,
            "birdConfirmed": bool(obs["confirmed"]) if obs else bool(base.get("_sampleSpecies")),
            "confidence": obs["confidence"] if obs else (0.98 if base.get("_sampleSpecies") else None),
            "favorite": is_fav,
            "userRating": int(cur.get("rating") or 0) if cur else 0,
        })

    points.sort(key=lambda x: x.get("takenAt") or 0)
    return {
        "isSample": is_sample,
        "total": len(geo_base),
        "matched": len(points),
        "birdTotal": bird_total,
        "countriesCount": len([k for k in countries_c if k[0] != "其他地区"]),
        "citiesCount": len(cities_c),
        "wetlandsCount": len(wetland_names),
        "years": [{"value": k, "count": v} for k, v in sorted(years_c.items(), reverse=True)],
        "countries": [{"value": k[0], "flag": k[1], "count": v} for k, v in countries_c.most_common(40)],
        "cities": [{"value": k[0], "countryZH": k[1], "flag": k[2], "count": v} for k, v in cities_c.most_common(80)],
        "folders": [{"value": k, "count": v} for k, v in folders_c.most_common(60)],
        "species": [{"scientificName": k[0], "commonNameZH": k[1], "count": v} for k, v in species_c.most_common(100)],
        "points": points,
    }


def _xml_esc(s: str) -> str:
    return (
        str(s or "")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
        .replace("'", "&apos;")
    )


def export_map_track(q_params, fmt: str = "gpx") -> str:
    """Exports filtered GPS footprints & birding hotspots as standard GPX 1.1 or KML 2.2."""
    data = query_map_points(q_params)
    pts = data["points"]
    # Downsample tightly-clustered waypoints (1 per ~50m or unique bird species) so GPX/KML stays crisp
    wpts = []
    seen_buckets = set()
    for p in pts:
        bk = (round(p["lat"], 3), round(p["lng"], 3), p.get("species") or "")
        if bk in seen_buckets:
            continue
        seen_buckets.add(bk)
        wpts.append(p)
        if len(wpts) >= 2000:
            break

    if fmt == "kml":
        lines = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<kml xmlns="http://www.opengis.net/kml/2.2">',
            '  <Document>',
            '    <name>LocalShelf Travel &amp; Birding Footprints</name>',
        ]
        for p in wpts:
            name = f"{p['speciesZH']} ({p['cityZH']})" if p.get("speciesZH") else f"{p['cityZH']} · {p['title']}"
            desc = f"{p.get('placeZH') or ''} | {p.get('camera') or ''} | {p.get('species') or ''}"
            lines.append("    <Placemark>")
            lines.append(f"      <name>{_xml_esc(name)}</name>")
            lines.append(f"      <description>{_xml_esc(desc)}</description>")
            lines.append(f"      <Point><coordinates>{p['lng']},{p['lat']},0</coordinates></Point>")
            lines.append("    </Placemark>")
        if len(wpts) >= 2:
            coords = " ".join(f"{p['lng']},{p['lat']},0" for p in wpts)
            lines.append("    <Placemark><name>Travel Route</name><LineString><coordinates>" + coords + "</coordinates></LineString></Placemark>")
        lines.extend(["  </Document>", "</kml>"])
        return "\n".join(lines)

    # Default: GPX 1.1
    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<gpx version="1.1" creator="LocalShelf v1.4.0" xmlns="http://www.topografix.com/GPX/1/1">',
        "  <metadata><name>LocalShelf Travel &amp; Birding Track</name></metadata>",
    ]
    for p in wpts:
        name = f"{p['speciesZH']} · {p['cityZH']}" if p.get("speciesZH") else f"{p['cityZH']} · {p['title']}"
        iso_t = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(p["takenAt"])) if p.get("takenAt") else ""
        lines.append(f'  <wpt lat="{p["lat"]}" lon="{p["lng"]}">')
        lines.append(f"    <name>{_xml_esc(name)}</name>")
        if p.get("species"):
            lines.append(f"    <desc>{_xml_esc(p['species'])} ({_xml_esc(p.get('placeZH') or '')})</desc>")
        if iso_t:
            lines.append(f"    <time>{iso_t}</time>")
        lines.append("  </wpt>")
    if len(wpts) >= 2:
        lines.append("  <trk><name>LocalShelf Route</name><trkseg>")
        for p in wpts:
            lines.append(f'    <trkpt lat="{p["lat"]}" lon="{p["lng"]}" />')
        lines.append("  </trkseg></trk>")
    lines.append("</gpx>")
    return "\n".join(lines)


def get_photo_timeline():
    """Returns Year -> Month photo counts across all 70k+ photos, version-cached (<1ms!)."""
    ver = catalog_db.get_versions()["payload"]
    with _cache_lock:
        if _timeline_cache["key"] == ver and _timeline_cache["data"] is not None:
            return _timeline_cache["data"]

    real_photos, _ = catalog_db.get_payloads_readonly("photo")
    src = real_photos if real_photos else FIXTURE_PHOTOS
    ym_counts = defaultdict(Counter)
    for p in src:
        ts = p.get("takenAt")
        if not ts:
            continue
        try:
            lt = time.localtime(ts)
            ym_counts[str(lt.tm_year)][lt.tm_mon] += 1
        except Exception:
            pass
    years = []
    for yr in sorted(ym_counts.keys(), reverse=True):
        months = [{"month": m, "count": ym_counts[yr][m]} for m in range(12, 0, -1) if ym_counts[yr][m] > 0]
        years.append({"year": yr, "total": sum(ym_counts[yr].values()), "months": months})
    out = {"years": years, "totalPhotos": len(src)}
    with _cache_lock:
        _timeline_cache["key"] = ver
        _timeline_cache["data"] = out
    return out


def get_photos_on_this_day(month_param=None, day_param=None):
    """Returns 'On This Day' (那年今日) photo memories across previous years."""
    now_lt = time.localtime()
    target_m = int(month_param) if month_param else now_lt.tm_mon
    target_d = int(day_param) if day_param else now_lt.tm_mday
    real_photos, _ = catalog_db.get_payloads_readonly("photo")
    if not real_photos:
        return {"month": target_m, "day": target_d, "total": 0, "years": []}

    observations = catalog_db.get_bird_observations()
    curations = catalog_db.get_all_curations()
    by_year = defaultdict(list)
    near_by_year = defaultdict(list)
    for p in real_photos:
        ts = p.get("takenAt")
        if not ts:
            continue
        try:
            lt = time.localtime(ts)
        except Exception:
            continue
        if lt.tm_mon == target_m and lt.tm_mday == target_d:
            by_year[lt.tm_year].append(p)
        elif lt.tm_mon == target_m and abs(lt.tm_mday - target_d) <= 2:
            near_by_year[lt.tm_year].append(p)

    exact = bool(by_year)
    chosen = by_year if exact else near_by_year
    years_out = []
    total = 0
    for yr in sorted(chosen.keys(), reverse=True):
        items = [enrich_photo(dict(p), observations, curations) for p in chosen[yr][:12]]
        total += len(chosen[yr])
        years_out.append({
            "year": yr,
            "yearsAgo": max(0, now_lt.tm_year - yr),
            "count": len(chosen[yr]),
            "photos": items,
        })
    return {
        "month": target_m,
        "day": target_d,
        "exactMatch": exact,
        "total": total,
        "years": years_out[:12],
    }


def build_creators(films, series):
    people = defaultdict(lambda: {"works": [], "work_objs": [], "genres": Counter(), "role": "Director / 导演"})
    for f in films:
        for d in f.get("directors") or []:
            people[d]["works"].append(f["title"])
            people[d]["work_objs"].append({
                "assetId": f.get("assetId"),
                "title": f["title"],
                "kind": "film",
                "year": f.get("year"),
                "quality": f.get("quality") or f.get("container"),
                "hdr": f.get("hdr"),
                "edition": f.get("edition"),
                "poster": f.get("poster"),
                "genres": (f.get("genres") or [])[:3],
            })
            people[d]["genres"].update(f.get("genres") or [])
    for s in series:
        for st in s.get("studios") or []:
            people[st]["works"].append(s["title"])
            people[st]["work_objs"].append({
                "assetId": s.get("assetId") or s.get("id"),
                "title": s["title"],
                "kind": "series",
                "year": s.get("year"),
                "quality": f"{s.get('totalEpisodes') or len(s.get('episodes') or [])} EP",
                "hdr": None,
                "edition": "Series",
                "poster": s.get("poster"),
                "genres": [s["genre"]] if s.get("genre") else [],
            })
            people[st]["role"] = "Studio / 制作公司"
    creators = []
    for name, info in people.items():
        works = list(dict.fromkeys(info["works"]))
        seen_titles = set()
        dedup_objs = []
        for wo in info["work_objs"]:
            if wo["title"] not in seen_titles:
                seen_titles.add(wo["title"])
                dedup_objs.append(wo)
        creators.append({
            "name": name,
            "role": info["role"],
            "worksCount": len(works),
            "topGenres": [g for g, _ in info["genres"].most_common(4)] or ["—"],
            "notableWorks": works[:10],
            "works": dedup_objs[:12],
        })
    creators.sort(key=lambda c: -c["worksCount"])
    return creators[:40]


def get_facets():
    vers = catalog_db.get_versions()
    cache_key = (vers["payload"], vers["bird"])
    with _cache_lock:
        if _facets_cache["key"] == cache_key and _facets_cache["data"] is not None:
            return _facets_cache["data"]

    photos, _ = catalog_db.get_payloads_readonly("photo")
    films, _ = catalog_db.get_payloads_readonly("film")
    albums, _ = catalog_db.get_payloads_readonly("album")
    observations = catalog_db.get_bird_observations()
    roots = catalog_db.list_roots()

    photo_folders = Counter()
    cameras = Counter()
    lenses = Counter()
    years = Counter()
    species_c = Counter()
    telephoto_200 = 0
    telephoto_100 = 0

    source_photos = photos if photos else FIXTURE_PHOTOS
    for p in source_photos:
        if p.get("folder"):
            photo_folders[p["folder"]] += 1
        if p.get("camera"):
            cameras[p["camera"]] += 1
        if p.get("lens"):
            lenses[p["lens"]] += 1
        fl = p.get("focalLength")
        if fl:
            try:
                fl_v = float(fl)
                if fl_v >= 200:
                    telephoto_200 += 1
                if fl_v >= 100:
                    telephoto_100 += 1
            except (TypeError, ValueError):
                pass
        if p.get("takenAt"):
            try:
                years[time.strftime("%Y", time.localtime(p["takenAt"]))] += 1
            except Exception:
                pass
        obs = observations.get(p["assetId"])
        if obs and obs.get("scientificName"):
            lbl = obs.get("commonNameZH") or TAXONOMY_BY_SCI.get(obs["scientificName"], {}).get("commonNameZH") or obs["scientificName"]
            species_c[(obs["scientificName"], lbl)] += 1

    # Also expose top offline-geocoded cities for photo/map filtering
    geo_base, geo_is_sample = _get_geo_photos_base()
    cities_c = Counter()
    if not geo_is_sample:
        for g in geo_base:
            if g.get("cityZH"):
                cities_c[g["cityZH"]] += 1

    film_containers = Counter()
    film_qualities = Counter()
    film_folders = Counter()
    movie_count = 0
    clip_count = 0
    for f in films:
        if f.get("container"):
            film_containers[f["container"]] += 1
        if f.get("quality"):
            film_qualities[f["quality"]] += 1
        folder = f.get("folder") or (os.path.basename((f.get("folderPath") or "").rstrip("\\/")) if f.get("folderPath") else "")
        if folder:
            film_folders[folder] += 1
        is_clip = f.get("isCameraClip") if "isCameraClip" in f else is_camera_clip_filename(f.get("filename") or "")
        if is_clip:
            clip_count += 1
        else:
            movie_count += 1

    music_genres = Counter()
    music_formats = Counter()
    for a in albums:
        if a.get("genre") and a["genre"] != "—":
            for g in str(a["genre"]).split("/"):
                gs = g.strip()
                if gs:
                    music_genres[gs] += 1
        if a.get("format"):
            music_formats[a["format"].split(" ")[0]] += 1

    out = {
        "roots": [{"id": r["id"], "path": r["path"], "label": os.path.basename(r["path"].rstrip("\\/")) or r["path"]} for r in roots],
        "photoFolders": [{"value": k, "count": v} for k, v in photo_folders.most_common(80)],
        "photoCities": [{"value": k, "count": v} for k, v in cities_c.most_common(60)],
        "cameras": [{"value": k, "count": v} for k, v in cameras.most_common(40)],
        "lenses": [{"value": k, "count": v} for k, v in lenses.most_common(40)],
        "photoYears": [{"value": k, "count": v} for k, v in sorted(years.items(), reverse=True)],
        "telephoto100Count": telephoto_100,
        "telephoto200Count": telephoto_200,
        "birdSpecies": [{"scientificName": k[0], "commonNameZH": k[1], "count": v} for k, v in species_c.most_common(100)],
        "filmContainers": [{"value": k, "count": v} for k, v in film_containers.most_common(20)],
        "filmQualities": [{"value": k, "count": v} for k, v in film_qualities.most_common(20)],
        "filmFolders": [{"value": k, "count": v} for k, v in film_folders.most_common(60)],
        "movieCount": movie_count,
        "clipCount": clip_count,
        "musicGenres": [{"value": k, "count": v} for k, v in music_genres.most_common(40)],
        "musicFormats": [{"value": k, "count": v} for k, v in music_formats.most_common(20)],
    }
    with _cache_lock:
        _facets_cache["key"] = cache_key
        _facets_cache["data"] = out
    return out


def query_photos_paginated(q_params):
    """Zero-copy 70k+ photo pagination: filters read-only cached payloads, enriches ONLY the requested page!"""
    q = (q_params.get("q") or "").strip().lower()
    folder = (q_params.get("folder") or "").strip()
    root_id = (q_params.get("rootId") or "").strip()
    camera = (q_params.get("camera") or "").strip()
    lens = (q_params.get("lens") or "").strip()
    year = (q_params.get("year") or "").strip()
    month_s = (q_params.get("month") or "").strip()
    month_int = int(month_s) if month_s.isdigit() else 0
    city_zh = (q_params.get("cityZH") or "").strip()
    min_focal = float(q_params.get("minFocalLength") or 0)
    species = (q_params.get("species") or "").strip().lower()
    burst_group = (q_params.get("burstGroupId") or "").strip()
    collection_id = (q_params.get("collectionId") or "").strip()
    has_raw = q_params.get("hasRaw") == "true"
    has_bird = q_params.get("hasBird") == "true"
    confirmed_only = q_params.get("confirmedOnly") == "true"
    unanalyzed_only = q_params.get("unanalyzedOnly") == "true"
    has_gps = q_params.get("hasGps") == "true"
    favorite_only = q_params.get("favorite") == "true"
    burst_only = q_params.get("burstOnly") == "true"
    min_rating = int(q_params.get("minRating") or 0)
    sort = q_params.get("sort") or "date_desc"
    page = max(1, int(q_params.get("page") or 1))
    page_size = max(1, min(200, int(q_params.get("pageSize") or 60)))

    real_photos, real_total = catalog_db.get_payloads_readonly("photo")
    is_sample = real_total == 0
    photos = real_photos if real_photos else FIXTURE_PHOTOS
    observations = catalog_db.get_bird_observations()
    curations = catalog_db.get_all_curations()
    memberships = catalog_db.get_all_collection_memberships()
    analyzed = catalog_db.analyzed_bird_assets() if unanalyzed_only else set()
    col_ids = catalog_db.get_collection_asset_ids(collection_id) if collection_id else None

    city_ids = None
    if city_zh:
        geo_base, _ = _get_geo_photos_base()
        city_ids = {g["assetId"] for g in geo_base if g.get("cityZH") == city_zh}

    # Fast path when no filters are active & default newest-first sort (already ordered by sort_key DESC!)
    no_filters = not (
        q or folder or root_id or camera or lens or year or month_int or city_zh or min_focal > 0
        or species or burst_group or collection_id or has_raw or has_bird or confirmed_only
        or unanalyzed_only or has_gps or favorite_only or burst_only or min_rating > 0
    )

    if no_filters and sort == "date_desc":
        total = len(photos)
        start = (page - 1) * page_size
        page_slice = photos[start : start + page_size]
        items = [enrich_photo(dict(p), observations, curations, memberships) for p in page_slice]
        return {
            "items": items,
            "total": total,
            "libraryTotal": real_total,
            "isSample": is_sample,
            "page": page,
            "pageSize": page_size,
            "totalPages": max(1, (total + page_size - 1) // page_size),
        }

    # Precompute timestamp bounds for fast year/month filtering without strftime() per photo!
    ts_lo, ts_hi = None, None
    if year and year.isdigit():
        yr_i = int(year)
        if 1 <= month_int <= 12:
            ts_lo = time.mktime((yr_i, month_int, 1, 0, 0, 0, 0, 0, -1))
            ny, nm = (yr_i + 1, 1) if month_int == 12 else (yr_i, month_int + 1)
            ts_hi = time.mktime((ny, nm, 1, 0, 0, 0, 0, 0, -1))
        else:
            ts_lo = time.mktime((yr_i, 1, 1, 0, 0, 0, 0, 0, -1))
            ts_hi = time.mktime((yr_i + 1, 1, 1, 0, 0, 0, 0, 0, -1))

    filtered = []
    for p in photos:
        aid = p["assetId"]
        if col_ids is not None and aid not in col_ids:
            continue
        if city_ids is not None and aid not in city_ids:
            continue
        if root_id and p.get("rootId") != root_id:
            continue
        if folder and p.get("folder") != folder:
            continue
        if camera and p.get("camera") != camera:
            continue
        if lens and p.get("lens") != lens:
            continue
        if ts_lo is not None:
            ta = p.get("takenAt")
            if not ta or ta < ts_lo or ta >= ts_hi:
                continue
        elif month_int:
            ta = p.get("takenAt")
            if not ta:
                continue
            try:
                if time.localtime(ta).tm_mon != month_int:
                    continue
            except Exception:
                continue
        if min_focal > 0:
            fl = p.get("focalLength")
            if not fl or float(fl) < min_focal:
                continue
        if has_raw and not p.get("hasRaw"):
            continue
        if has_gps and (p.get("lat") is None or p.get("lng") is None):
            continue
        if burst_only and not p.get("burstGroupId"):
            continue
        if burst_group and p.get("burstGroupId") != burst_group:
            continue
        if unanalyzed_only and aid in analyzed:
            continue

        obs = observations.get(aid)
        if has_bird and not (obs and obs.get("scientificName")):
            continue
        if confirmed_only and not (obs and obs.get("confirmed")):
            continue
        if species and (not obs or (obs.get("scientificName") or "").lower() != species):
            continue

        cur = curations.get(aid)
        if favorite_only and not (cur and cur.get("favorite")):
            continue
        if min_rating > 0 and (not cur or (cur.get("rating") or 0) < min_rating):
            continue

        if q:
            sci = obs.get("scientificName") if obs else None
            tax = TAXONOMY_BY_SCI.get(sci, {}) if sci else {}
            hay = " ".join(str(x) for x in [
                p.get("title"), p.get("filename"), p.get("folder"), p.get("camera"), p.get("lens"),
                sci, (obs.get("commonNameZH") if obs else None) or tax.get("commonNameZH"),
                tax.get("commonNameEN"), tax.get("familyZH"),
                " ".join(cur.get("tags") or []) if cur else None,
                cur.get("notes") if cur else None,
                obs.get("notes") if obs else None,
            ] if x).lower()
            if q not in hay:
                continue
        filtered.append(p)

    if sort == "date_asc":
        filtered.sort(key=lambda x: x.get("takenAt") or 0)
    elif sort == "name_asc":
        filtered.sort(key=lambda x: (x.get("filename") or "").lower())
    elif sort == "confidence_desc":
        filtered.sort(key=lambda x: ((observations.get(x["assetId"]) or {}).get("confidence") or -1, x.get("takenAt") or 0), reverse=True)
    elif sort == "rating_desc":
        filtered.sort(key=lambda x: ((curations.get(x["assetId"]) or {}).get("rating") or 0, int(bool((curations.get(x["assetId"]) or {}).get("favorite"))), x.get("takenAt") or 0), reverse=True)
    elif not no_filters:
        filtered.sort(key=lambda x: x.get("takenAt") or 0, reverse=True)

    total = len(filtered)
    start = (page - 1) * page_size
    page_slice = filtered[start : start + page_size]
    items = [enrich_photo(dict(p), observations, curations, memberships) for p in page_slice]
    return {
        "items": items,
        "total": total,
        "libraryTotal": real_total,
        "isSample": is_sample,
        "page": page,
        "pageSize": page_size,
        "totalPages": max(1, (total + page_size - 1) // page_size),
    }


def query_films_paginated(q_params):
    q = (q_params.get("q") or "").strip().lower()
    root_id = (q_params.get("rootId") or "").strip()
    folder = (q_params.get("folder") or "").strip()
    clip_filter = (q_params.get("clipFilter") or "all").strip().lower()
    quality = (q_params.get("quality") or "").strip()
    hdr = (q_params.get("hdr") or "").strip()
    container = (q_params.get("container") or "").strip().upper()
    playable_only = q_params.get("playable") == "true"
    has_nfo = q_params.get("hasNfo") == "true"
    favorite_only = q_params.get("favorite") == "true"
    min_rating = int(q_params.get("minRating") or 0)
    collection_id = (q_params.get("collectionId") or "").strip()
    sort = q_params.get("sort") or "date_desc"
    page = max(1, int(q_params.get("page") or 1))
    page_size = max(1, min(200, int(q_params.get("pageSize") or 48)))

    real_films, real_total = catalog_db.get_payloads_readonly("film")
    is_sample = real_total == 0
    films = real_films if real_films else get_sample_library()["films"]
    curations = catalog_db.get_all_curations()
    playback = catalog_db.get_all_playback_states()
    memberships = catalog_db.get_all_collection_memberships()
    col_ids = catalog_db.get_collection_asset_ids(collection_id) if collection_id else None

    edition_map = defaultdict(list)
    for f in films:
        gkey = f.get("editionGroupKey") or edition_group_key(f.get("title") or "", f.get("year"))
        if gkey:
            edition_map[gkey].append(f)

    filtered = []
    for f in films:
        aid = f["assetId"]
        if col_ids is not None and aid not in col_ids:
            continue
        if root_id and f.get("rootId") != root_id:
            continue
        f_folder = f.get("folder") or (os.path.basename((f.get("folderPath") or "").rstrip("\\/")) if f.get("folderPath") else "")
        if folder and f_folder != folder:
            continue
        is_clip = f.get("isCameraClip") if "isCameraClip" in f else is_camera_clip_filename(f.get("filename") or f.get("title") or "")
        if clip_filter == "movies" and is_clip:
            continue
        if clip_filter == "clips" and not is_clip:
            continue
        if quality and f.get("quality") != quality:
            continue
        if hdr and (f.get("hdr") or "") != hdr:
            continue
        if container and (f.get("container") or "").upper() != container:
            continue
        if playable_only and not f.get("playable"):
            continue
        if has_nfo and not f.get("hasNfo"):
            continue
        cur = curations.get(aid)
        if favorite_only and not (cur and cur.get("favorite")):
            continue
        if min_rating > 0 and (not cur or (cur.get("rating") or 0) < min_rating):
            continue
        if q:
            hay = " ".join(str(x) for x in [
                f.get("title"), f.get("originalTitle"), f.get("filename"), f_folder,
                f.get("plot"), f.get("edition"), " ".join(f.get("directors") or []),
                " ".join(f.get("actors") or []), " ".join(f.get("genres") or []),
                " ".join(cur.get("tags") or []) if cur else None,
                cur.get("notes") if cur else None,
            ] if x).lower()
            if q not in hay:
                continue
        filtered.append(f)

    if sort == "title_asc":
        filtered.sort(key=lambda x: (x.get("title") or "").lower())
    elif sort == "year_desc":
        filtered.sort(key=lambda x: (x.get("year") or 0, (x.get("title") or "").lower()), reverse=True)
    elif sort == "size_desc":
        filtered.sort(key=lambda x: x.get("sizeBytes") or 0, reverse=True)
    elif sort == "rating_desc":
        filtered.sort(key=lambda x: ((curations.get(x["assetId"]) or {}).get("rating") or 0, float(x.get("rating") or 0)), reverse=True)

    total = len(filtered)
    start = (page - 1) * page_size
    page_slice = filtered[start : start + page_size]
    items = [enrich_film(dict(f), curations, playback, edition_map, memberships) for f in page_slice]
    return {
        "items": items,
        "total": total,
        "libraryTotal": real_total,
        "isSample": is_sample,
        "page": page,
        "pageSize": page_size,
        "totalPages": max(1, (total + page_size - 1) // page_size),
    }


def query_series_paginated(q_params):
    q = (q_params.get("q") or "").strip().lower()
    page = max(1, int(q_params.get("page") or 1))
    page_size = max(1, min(200, int(q_params.get("pageSize") or 48)))

    real_series, real_total = catalog_db.get_payloads("series")
    is_sample = real_total == 0
    series = real_series if real_series else [dict(s) for s in get_sample_library()["anime"]]
    playback = catalog_db.get_all_playback_states()
    curations = catalog_db.get_all_curations()

    filtered = []
    for s in series:
        cur = curations.get(s.get("id") or s.get("assetId"), {})
        s["favorite"] = bool(cur.get("favorite"))
        s["userRating"] = int(cur.get("rating") or 0)
        if not s.get("poster") and s.get("episodes") and s["episodes"][0].get("resourceId"):
            s["poster"] = thumb_url(s["episodes"][0]["resourceId"], 480)
        for ep in s.get("episodes") or []:
            rid = ep.get("resourceId")
            if rid and rid in playback:
                ep["resumeTimeSeconds"] = playback[rid]
        if q:
            hay = " ".join(str(x) for x in [s.get("title"), s.get("originalTitle"), s.get("creator"), s.get("genre"), s.get("plot")] if x).lower()
            if q not in hay:
                continue
        filtered.append(s)

    total = len(filtered)
    start = (page - 1) * page_size
    return {
        "items": filtered[start : start + page_size],
        "total": total,
        "libraryTotal": real_total,
        "isSample": is_sample,
        "page": page,
        "pageSize": page_size,
        "totalPages": max(1, (total + page_size - 1) // page_size),
    }


def query_albums_paginated(q_params):
    q = (q_params.get("q") or "").strip().lower()
    genre = (q_params.get("genre") or "").strip().lower()
    fmt = (q_params.get("format") or "").strip().lower()
    favorite_only = q_params.get("favorite") == "true"
    page = max(1, int(q_params.get("page") or 1))
    page_size = max(1, min(200, int(q_params.get("pageSize") or 48)))

    real_albums, real_total = catalog_db.get_payloads("album")
    is_sample = real_total == 0
    albums = real_albums if real_albums else [dict(a) for a in get_sample_library()["music"]]
    curations = catalog_db.get_all_curations()

    filtered = []
    for a in albums:
        cur = curations.get(a.get("id") or a.get("assetId"), {})
        a["favorite"] = bool(cur.get("favorite"))
        a["userRating"] = int(cur.get("rating") or 0)
        if favorite_only and not a["favorite"]:
            continue
        if genre and genre not in (a.get("genre") or "").lower():
            continue
        if fmt and not (a.get("format") or "").lower().startswith(fmt):
            continue
        if q:
            track_titles = " ".join(t.get("title") or "" for t in a.get("tracks") or [])
            hay = " ".join(str(x) for x in [a.get("title"), a.get("artist"), a.get("genre"), a.get("format"), track_titles] if x).lower()
            if q not in hay:
                continue
        filtered.append(a)

    total = len(filtered)
    start = (page - 1) * page_size
    return {
        "items": filtered[start : start + page_size],
        "total": total,
        "libraryTotal": real_total,
        "isSample": is_sample,
        "page": page,
        "pageSize": page_size,
        "totalPages": max(1, (total + page_size - 1) // page_size),
    }


def build_library():
    sample = get_sample_library()
    all_films_ro, film_total = catalog_db.get_payloads_readonly("film")
    all_series_ro, series_total = catalog_db.get_payloads_readonly("series")
    all_albums_ro, album_total = catalog_db.get_payloads_readonly("album")
    all_photos_ro, photo_total = catalog_db.get_payloads_readonly("photo")
    observations = catalog_db.get_bird_observations()
    curations = catalog_db.get_all_curations()
    playback = catalog_db.get_all_playback_states()

    sample_categories = []
    lib = {}

    films_page = [enrich_film(dict(f), curations, playback) for f in all_films_ro[:120]]
    lib["films"] = films_page or sample["films"]
    lib["anime"] = [dict(s) for s in all_series_ro[:120]] or sample["anime"]
    lib["music"] = [dict(a) for a in all_albums_ro[:120]] or sample["music"]

    photo_sample_slice = all_photos_ro[:120] if all_photos_ro else FIXTURE_PHOTOS[:120]
    lib["photos"] = [enrich_photo(dict(p), observations, curations) for p in photo_sample_slice]

    # Full-library quotes & creators across ALL films and series (not capped at 120!)
    quotes = [q for f in all_films_ro for q in (f.get("quotes") or [])][:300]
    lib["quotes"] = quotes or sample["quotes"]
    creators = build_creators(all_films_ro, all_series_ro)
    lib["creators"] = creators or sample["creators"]

    # Build fast travel pins from cached geo-tagged photos only (avoids scanning 60k+ non-GPS photos!)
    geo_base, geo_is_sample = _get_geo_photos_base()
    if not geo_is_sample and geo_base:
        pins = build_travel_pins(geo_base, birds_only=False)
        bird_geo = [g for g in geo_base if g["assetId"] in observations]
        bird_pins = build_travel_pins(bird_geo, birds_only=True) if bird_geo else []
    else:
        pins = []
        bird_pins = []
    lib["travelPins"] = pins or sample["travelPins"]
    lib["birdTravelPins"] = bird_pins
    lib["transcodePresets"] = transcoder.get_presets()
    real_nodes = network_mgr.list_nodes()
    lib["networkServers"] = real_nodes if real_nodes else sample["networkServers"]

    for key, real in (
        ("films", film_total), ("anime", series_total), ("music", album_total), ("photos", photo_total),
        ("quotes", quotes), ("creators", creators), ("travelPins", pins),
    ):
        if not real:
            sample_categories.append(key)
    if not real_nodes:
        sample_categories.append("networkServers")

    lib["sampleCategories"] = sample_categories
    lib["counts"] = {
        "films": film_total,
        "series": series_total,
        "albums": album_total,
        "photos": photo_total,
        "quotes": len(quotes),
        "birds": len(observations),
    }
    return lib


def search_everything(q, kind_filter="", limit=50):
    ql = q.strip().lower()
    kinds = [kind_filter] if kind_filter and kind_filter not in ("all", "bird") else None
    results = []
    if ql and kind_filter != "bird":
        fts_hits = catalog_db.search_fts(q, limit=limit, kinds=kinds)
        payload_cache = {}
        for hit in fts_hits:
            if hit.get("kind") == "quote" and hit.get("assetId"):
                aid = hit["assetId"]
                if aid not in payload_cache:
                    payload_cache[aid] = catalog_db.get_payload(aid) or {}
                pl = payload_cache[aid]
                if pl.get("resourceId"):
                    hit["resourceId"] = pl["resourceId"]
                hit["playable"] = bool(pl.get("playable"))
                if not hit.get("poster") and pl.get("poster"):
                    hit["poster"] = pl["poster"]
            results.append(hit)

    if ql and (not kind_filter or kind_filter in ("all", "bird")):
        for o in catalog_db.list_bird_observations(limit=500, search=q):
            results.append({
                "assetId": o["assetId"],
                "kind": "bird",
                "title": f"{o['commonNameZH'] or ''} {o['scientificName']}".strip(),
                "snippet": f"{o['commonNameEN'] or ''} • {o.get('familyZH') or o.get('family') or ''} • {o['state']} • {o['confidence'] * 100:.1f}%"
                           + (" • confirmed" if o["confirmed"] else ""),
                "thumbUrl": thumb_url(o["resourceId"], 160) if o["resourceId"] else None,
            })

    # Also match user curation tags/notes!
    if ql and (not kind_filter or kind_filter == "all"):
        for aid, cur in catalog_db.get_all_curations().items():
            tag_str = " ".join(cur.get("tags") or [])
            note_str = cur.get("notes") or ""
            if ql in tag_str.lower() or ql in note_str.lower():
                payload = catalog_db.get_payload(aid)
                if payload:
                    k = "photo" if aid.startswith("photo_") else "film" if aid.startswith("film_") else "series" if aid.startswith("series_") else "album"
                    results.append({
                        "assetId": aid,
                        "kind": k,
                        "title": payload.get("title") or aid,
                        "snippet": f"Tags: {tag_str} {note_str}".strip()[:180],
                        "thumbUrl": payload.get("thumbUrl") or payload.get("poster") or payload.get("cover"),
                    })

    seen, deduped = set(), []
    for r in results:
        key = (r["assetId"], r["kind"], r["title"], r.get("timestamp"))
        if key in seen:
            continue
        seen.add(key)
        deduped.append(r)
    return deduped[:limit]


def subtitles_to_vtt(path):
    lines = ["WEBVTT", ""]
    for c in media_parser.parse_subtitles(path):
        def ts(sec):
            ms = int(round((sec - int(sec)) * 1000))
            return f"{fmt_timestamp(sec)}.{ms:03d}"
        lines.append(f"{ts(c['timestampSeconds'])} --> {ts(max(c['endSeconds'], c['timestampSeconds'] + 0.5))}")
        lines.append(c["text"])
        lines.append("")
    return "\n".join(lines)


# ----------------------------------------------------------------------
# Bird Analysis (Single Photo + High-Throughput GPU Batched Whole-Library Scan)
# ----------------------------------------------------------------------

def analyze_bird_image(
    asset_id,
    res_id,
    img_path,
    bypass_gate=False,
    mode="smart",
    crop=None,
    presence_gate_cosine=None,
    use_personal_prototypes=True,
):
    """Classifies one image, stores its 768-dim visual embedding, and saves the observation."""
    img = open_image_any(img_path)
    if img is None:
        return None
    started = time.time()
    with classifier_lock:
        res = classifier.classify(
            img.convert("RGB"),
            presence_gate_bypassed=bypass_gate,
            mode=mode,
            crop=crop,
            presence_gate_cosine=presence_gate_cosine,
            use_personal_prototypes=use_personal_prototypes,
            return_embedding=True,
        )
    emb_vec = res.pop("_embedding", None)
    res["inferenceMs"] = int((time.time() - started) * 1000)
    res["assetId"] = asset_id
    res["resourceId"] = res_id
    res["imagePath"] = img_path
    res["filename"] = os.path.basename(img_path)
    res["imageUrl"] = thumb_url(res_id, 1080)
    # Attach Geo-Temporal Migration & Rarity Advisory using EXIF GPS + capture month
    if asset_id and res["emittedState"] != "NO_BIRD_DETECTED":
        pl = catalog_db.get_payload(asset_id) or {}
        p_lat = pl.get("lat")
        p_lng = pl.get("lng")
        p_ts = pl.get("takenAt")
        p_month = None
        if p_ts:
            try:
                p_month = time.localtime(p_ts).tm_mon
            except Exception:
                pass
        place_zh = reverse_geocode(float(p_lat), float(p_lng))["placeZH"] if (p_lat is not None and p_lng is not None) else None
        adv = build_geo_temporal_advisory(res.get("emittedScientificName") or res.get("rawTop1Species"), lat=p_lat, month=p_month, place_zh=place_zh)
        if adv:
            res["geoTemporalAdvisory"] = adv
    now = time.time()
    if asset_id and emb_vec is not None and crop is None:
        sci_for_emb = res["emittedScientificName"] if res["emittedState"] == "SPECIES_CANDIDATE" else None
        catalog_db.upsert_bird_embedding(asset_id, emb_vec, scientific_name=sci_for_emb)
    if res["emittedState"] != "NO_BIRD_DETECTED":
        catalog_db.insert_bird_observation(
            f"{asset_id}:auto",
            asset_id,
            res["emittedScientificName"],
            res["emittedCommonNameZH"],
            res["emittedCommonNameEN"],
            res.get("family") or res.get("genus"),
            res["emittedState"],
            res["emittedConfidence"],
            res["rawTop1Logit"],
            now,
            extra={
                "crop": res.get("detectedCrop"),
                "inferenceMode": res.get("inferenceMode"),
                "peakCosine": res.get("peakCosine"),
                "confidenceTier": res.get("confidenceTier"),
                "order": res.get("order"),
                "familyZH": res.get("familyZH"),
            },
        )
        res["saved"] = True
    else:
        res["saved"] = False
    if asset_id and not bypass_gate and crop is None:
        catalog_db.log_bird_analysis(asset_id, res["emittedState"], now)
    return res


class BirdBatch:
    """Runs presence-gated bird classification over library photos with GPU batching & prefetch."""

    def __init__(self):
        self.lock = threading.Lock()
        self.cancel = threading.Event()
        self.state = {
            "state": "idle", "total": 0, "done": 0, "birds": 0, "noBird": 0, "errors": 0,
            "current": None, "mode": "fast", "scope": "all",
            "startedAt": None, "finishedAt": None, "photosPerSec": 0.0, "etaSeconds": None,
            "recentFinds": [],
        }

    def status(self):
        with self.lock:
            st = dict(self.state)
            st["recentFinds"] = list(self.state["recentFinds"])
            return st

    def select_candidates(self, reanalyze=False, root_id=None, folder=None, camera=None, lens=None, year=None, min_focal=0.0):
        photos_ro, total_lib = catalog_db.get_payloads_readonly("photo")
        photos = photos_ro if photos_ro else FIXTURE_PHOTOS
        total_all = len(photos)
        done = set() if reanalyze else catalog_db.analyzed_bird_assets()
        ts_lo, ts_hi = None, None
        if year and str(year).isdigit():
            yr_i = int(year)
            ts_lo = time.mktime((yr_i, 1, 1, 0, 0, 0, 0, 0, -1))
            ts_hi = time.mktime((yr_i + 1, 1, 1, 0, 0, 0, 0, 0, -1))
        min_fl = float(min_focal or 0.0)
        todo = []
        for p in photos:
            aid = p.get("assetId")
            if not aid or aid in done:
                continue
            if root_id and p.get("rootId") != root_id:
                continue
            if folder and p.get("folder") != folder:
                continue
            if camera and p.get("camera") != camera:
                continue
            if lens and p.get("lens") != lens:
                continue
            if ts_lo is not None:
                ta = p.get("takenAt")
                if not ta or ta < ts_lo or ta >= ts_hi:
                    continue
            if min_fl > 0:
                fl = p.get("focalLength")
                if not fl:
                    continue
                try:
                    if float(fl) < min_fl:
                        continue
                except (TypeError, ValueError):
                    continue
            todo.append(p)
        return todo, total_all

    def preview(self, **kwargs):
        todo, total_all = self.select_candidates(**kwargs)
        reanalyze = bool(kwargs.get("reanalyze", False))
        if reanalyze:
            already_done = 0
        else:
            all_matching, _ = self.select_candidates(**{**kwargs, "reanalyze": True})
            already_done = max(0, len(all_matching) - len(todo))
        return {
            "matchingCount": len(todo),
            "alreadyAnalyzedCount": already_done,
            "libraryTotal": total_all,
            "skippedCount": max(0, total_all - len(todo)),
        }

    def start(self, reanalyze=False, mode="fast", root_id=None, folder=None, camera=None, lens=None, year=None, min_focal=0.0):
        with self.lock:
            if self.state["state"] == "running":
                return False
            todo, _ = self.select_candidates(
                reanalyze=reanalyze, root_id=root_id, folder=folder,
                camera=camera, lens=lens, year=year, min_focal=min_focal,
            )
            self.cancel.clear()
            mode = "smart" if mode == "smart" else "fast"
            scope_parts = [x for x in [
                f"≥{int(min_focal)}mm" if min_focal and float(min_focal) > 0 else None,
                camera, lens, year, folder, root_id,
            ] if x]
            scope = " · ".join(scope_parts) or "all"
            self.state = {
                "state": "running", "total": len(todo), "done": 0, "birds": 0, "noBird": 0, "errors": 0,
                "current": None, "mode": mode, "scope": scope,
                "startedAt": time.time(), "finishedAt": None, "photosPerSec": 0.0, "etaSeconds": None,
                "recentFinds": [],
            }
        threading.Thread(target=self._run, args=(todo, mode), daemon=True, name="bird-batch").start()
        return True

    def _record_progress(self, done_inc=0, birds_inc=0, nobird_inc=0, err_inc=0, current=None, find=None):
        with self.lock:
            self.state["done"] += done_inc
            self.state["birds"] += birds_inc
            self.state["noBird"] += nobird_inc
            self.state["errors"] += err_inc
            if current is not None:
                self.state["current"] = current
            if find is not None:
                self.state["recentFinds"] = [find] + self.state["recentFinds"][:11]
            elapsed = max(0.1, time.time() - (self.state["startedAt"] or time.time()))
            if self.state["done"] > 0:
                rate = self.state["done"] / elapsed
                self.state["photosPerSec"] = round(rate, 2)
                rem = max(0, self.state["total"] - self.state["done"])
                self.state["etaSeconds"] = int(round(rem / rate)) if rate > 0.01 else None

    def _resolve_photo_resource(self, p):
        res_id = p.get("resourceId")
        res = catalog_db.get_resource(res_id) if res_id else None
        if not res:
            resources = catalog_db.get_resources_for_asset(p["assetId"])
            res = next((r for r in resources if r["role"] in ("primaryOriginal", "birdSource", "rawComponent")), None)
        return res

    def _save_batch_result(self, p, res, out):
        now = time.time()
        if out["emittedState"] == "NO_BIRD_DETECTED":
            catalog_db.log_bird_analysis(p["assetId"], out["emittedState"], now)
            self._record_progress(done_inc=1, nobird_inc=1)
        else:
            catalog_db.insert_bird_observation(
                f"{p['assetId']}:auto", p["assetId"],
                out["emittedScientificName"], out["emittedCommonNameZH"], out["emittedCommonNameEN"],
                out.get("family") or out.get("genus"), out["emittedState"],
                out["emittedConfidence"], out["rawTop1Logit"], now,
                extra={
                    "crop": out.get("detectedCrop"),
                    "inferenceMode": out.get("inferenceMode"),
                    "peakCosine": out.get("peakCosine"),
                    "confidenceTier": out.get("confidenceTier"),
                    "order": out.get("order"),
                    "familyZH": out.get("familyZH"),
                },
            )
            catalog_db.log_bird_analysis(p["assetId"], out["emittedState"], now)
            self._record_progress(
                done_inc=1,
                birds_inc=1,
                find={
                    "assetId": p["assetId"],
                    "filename": p.get("filename") or p.get("title"),
                    "scientificName": out["emittedScientificName"],
                    "commonNameZH": out["emittedCommonNameZH"],
                    "confidence": out["emittedConfidence"],
                    "state": out["emittedState"],
                    "thumbUrl": thumb_url(res["id"], 160),
                },
            )

    def _run(self, todo, mode):
        if mode == "fast":
            # GPU-batched fast mode: prefetch & decode 8 photos in parallel, then run 1 single DirectML batch (16 views!)
            batch_size = 8
            with ThreadPoolExecutor(max_workers=4) as pool:
                for i in range(0, len(todo), batch_size):
                    if self.cancel.is_set():
                        break
                    chunk = todo[i : i + batch_size]
                    self._record_progress(current=chunk[0].get("filename") or chunk[0].get("title"))

                    def _load(p):
                        res = self._resolve_photo_resource(p)
                        if not res:
                            return p, None, None
                        img = open_image_any(res["file_path"], max_size=720)
                        return p, res, img

                    loaded = list(pool.map(_load, chunk))
                    valid = []
                    for p, res, img in loaded:
                        if img is None or res is None:
                            self._record_progress(done_inc=1, err_inc=1)
                        else:
                            valid.append((p, res, img))
                    if not valid or self.cancel.is_set():
                        continue
                    try:
                        with classifier_lock:
                            outs = classifier.classify_batch_fast([v[2] for v in valid], return_embedding=True)
                        for (p, res, _), out in zip(valid, outs):
                            emb_vec = out.pop("_embedding", None)
                            if emb_vec is not None:
                                sci_e = out["emittedScientificName"] if out["emittedState"] == "SPECIES_CANDIDATE" else None
                                catalog_db.upsert_bird_embedding(p["assetId"], emb_vec, scientific_name=sci_e)
                            self._save_batch_result(p, res, out)
                    except Exception as e:
                        print(f"Bird batch chunk error: {e}", flush=True)
                        self._record_progress(done_inc=len(valid), err_inc=len(valid))
        else:
            for p in todo:
                if self.cancel.is_set():
                    break
                self._record_progress(current=p.get("filename") or p.get("title"))
                try:
                    res = self._resolve_photo_resource(p)
                    out = analyze_bird_image(p["assetId"], res["id"], res["file_path"], mode="smart") if res else None
                    if out is None:
                        self._record_progress(done_inc=1, err_inc=1)
                    elif out["emittedState"] == "NO_BIRD_DETECTED":
                        self._record_progress(done_inc=1, nobird_inc=1)
                    else:
                        self._record_progress(
                            done_inc=1,
                            birds_inc=1,
                            find={
                                "assetId": p["assetId"],
                                "filename": p.get("filename") or p.get("title"),
                                "scientificName": out["emittedScientificName"],
                                "commonNameZH": out["emittedCommonNameZH"],
                                "confidence": out["emittedConfidence"],
                                "state": out["emittedState"],
                                "thumbUrl": thumb_url(res["id"], 160),
                            },
                        )
                except Exception as e:
                    print(f"Bird batch: {p.get('filename')}: {e}", flush=True)
                    self._record_progress(done_inc=1, err_inc=1)

        with self.lock:
            self.state["state"] = "cancelled" if self.cancel.is_set() else "finished"
            self.state["current"] = None
            self.state["etaSeconds"] = 0
            self.state["finishedAt"] = time.time()


bird_batch = BirdBatch()


# ----------------------------------------------------------------------
# Export Helpers
# ----------------------------------------------------------------------

def export_birds_csv():
    obs = catalog_db.list_bird_observations(limit=50000)
    buf = io.StringIO()
    # UTF-8 BOM so Microsoft Excel on Windows displays Chinese names cleanly!
    buf.write("\ufeff")
    writer = csv.writer(buf)
    writer.writerow([
        "ObservationDate", "CommonNameZH", "CommonNameEN", "ScientificName",
        "Family", "FamilyZH", "ProtectionLevel", "ProtectionZH", "GuildZH",
        "State", "Confirmed", "Confidence", "PeakCosine",
        "Filename", "Latitude", "Longitude", "Camera", "Lens", "Notes",
    ])
    for o in obs:
        payload = catalog_db.get_payload(o["assetId"]) or {}
        dt_str = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(o["observationDate"])) if o.get("observationDate") else ""
        tax = TAXONOMY_BY_SCI.get(o["scientificName"], {})
        writer.writerow([
            dt_str,
            o.get("commonNameZH") or tax.get("commonNameZH") or "",
            o.get("commonNameEN") or tax.get("commonNameEN") or "",
            o.get("scientificName") or "",
            o.get("family") or tax.get("family") or "",
            o.get("familyZH") or tax.get("familyZH") or "",
            tax.get("protectionLevel") or "",
            tax.get("protectionZH") or "",
            tax.get("guildZH") or "",
            o.get("state") or "",
            "Yes" if o.get("confirmed") else "No",
            f"{(o.get('confidence') or 0) * 100:.1f}%",
            f"{o['peakCosine']:.4f}" if o.get("peakCosine") is not None else "",
            o.get("filename") or payload.get("filename") or "",
            payload.get("lat") if payload.get("lat") is not None else "",
            payload.get("lng") if payload.get("lng") is not None else "",
            payload.get("camera") or "",
            payload.get("lens") or "",
            o.get("notes") or "",
        ])
    return buf.getvalue()


def export_birds_ebird_csv():
    """Exports bird observations in standard 19-column eBird Record Format CSV (importable to eBird.org)."""
    obs = catalog_db.list_bird_observations(limit=50000)
    buf = io.StringIO()
    writer = csv.writer(buf)
    for o in obs:
        sci = o.get("scientificName") or ""
        parts = sci.split(" ", 1)
        genus = parts[0] if parts else ""
        species = parts[1] if len(parts) > 1 else ""
        tax = TAXONOMY_BY_SCI.get(sci, {})
        common_en = o.get("commonNameEN") or tax.get("commonNameEN") or sci
        payload = catalog_db.get_payload(o["assetId"]) or {}
        lat = payload.get("lat")
        lng = payload.get("lng")
        geo = reverse_geocode(float(lat), float(lng)) if (lat is not None and lng is not None) else None
        loc_name = (geo["placeZH"] if geo else payload.get("folder") or "LocalShelf Archive")
        state_prov = geo["regionZH"] if geo else ""
        country_code = (geo["countryCode"] if geo else "") or "CN"
        ts = payload.get("takenAt") or o.get("observationDate")
        date_str = time.strftime("%m/%d/%Y", time.localtime(ts)) if ts else ""
        time_str = time.strftime("%H:%M", time.localtime(ts)) if ts else ""
        comment = " | ".join(x for x in [
            o.get("notes"),
            f"ZH: {o.get('commonNameZH') or tax.get('commonNameZH') or ''}",
            f"BioCLIP2 {((o.get('confidence') or 0)*100):.0f}%" + (" (Confirmed)" if o.get("confirmed") else ""),
            payload.get("filename"),
        ] if x)
        writer.writerow([
            common_en, genus, species, "1", comment,
            loc_name,
            f"{float(lat):.6f}" if lat is not None else "",
            f"{float(lng):.6f}" if lng is not None else "",
            date_str, time_str, state_prov, country_code,
            "Incidental", "1", "", "N", "", "", "Exported by LocalShelf Windows v1.4.0",
        ])
    return buf.getvalue()


def export_birds_birdreport_csv():
    """Exports bird observations in China Bird Watching Record Center (中国观鸟记录中心 birdreport.cn) UTF-8 BOM CSV."""
    obs = catalog_db.list_bird_observations(limit=50000)
    buf = io.StringIO()
    buf.write("\ufeff")
    writer = csv.writer(buf)
    writer.writerow([
        "记录日期", "开始时间", "地点名称", "国家", "省/直辖市", "城市/湿地",
        "纬度", "经度", "中文名", "拉丁学名", "英文名", "目", "科",
        "国家保护级别", "数量", "人工复核", "置信度", "拍摄文件", "备注",
    ])
    for o in obs:
        sci = o.get("scientificName") or ""
        tax = TAXONOMY_BY_SCI.get(sci, {})
        payload = catalog_db.get_payload(o["assetId"]) or {}
        lat = payload.get("lat")
        lng = payload.get("lng")
        geo = reverse_geocode(float(lat), float(lng)) if (lat is not None and lng is not None) else None
        ts = payload.get("takenAt") or o.get("observationDate")
        date_str = time.strftime("%Y-%m-%d", time.localtime(ts)) if ts else ""
        time_str = time.strftime("%H:%M", time.localtime(ts)) if ts else ""
        writer.writerow([
            date_str,
            time_str,
            geo["placeZH"] if geo else (payload.get("folder") or "本地摄影库"),
            geo["countryZH"] if geo else "中国",
            geo["regionZH"] if geo else "",
            geo["cityZH"] if geo else "",
            f"{float(lat):.6f}" if lat is not None else "",
            f"{float(lng):.6f}" if lng is not None else "",
            o.get("commonNameZH") or tax.get("commonNameZH") or sci,
            sci,
            o.get("commonNameEN") or tax.get("commonNameEN") or "",
            tax.get("orderZH") or tax.get("order") or "",
            o.get("familyZH") or tax.get("familyZH") or o.get("family") or "",
            tax.get("protectionZH") or "三有/常见",
            "1",
            "已确认" if o.get("confirmed") else "AI识别",
            f"{(o.get('confidence') or 0) * 100:.1f}%",
            o.get("filename") or payload.get("filename") or "",
            o.get("notes") or "",
        ])
    return buf.getvalue()


def parse_vtt_cues(vtt_text: str):
    """Parses WebVTT cues into [{timestamp, seconds, text}] for FTS5 indexing."""
    cues = []
    blocks = re.split(r"\r?\n\r?\n+", vtt_text or "")
    ts_re = re.compile(r"(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})\s*-->")
    tag_re = re.compile(r"<[^>]+>|\{[^}]+\}")
    for blk in blocks:
        lines = [ln.strip() for ln in blk.splitlines() if ln.strip()]
        if not lines:
            continue
        ts_line_idx = -1
        m = None
        for idx, ln in enumerate(lines[:2]):
            m = ts_re.search(ln)
            if m:
                ts_line_idx = idx
                break
        if ts_line_idx < 0 or m is None:
            continue
        hh = int(m.group(1) or 0)
        mm = int(m.group(2))
        ss = int(m.group(3))
        sec = hh * 3600 + mm * 60 + ss
        text = " ".join(lines[ts_line_idx + 1 :])
        text = tag_re.sub("", text).strip()
        if not text:
            continue
        cues.append({
            "timestamp": f"{hh:02d}:{mm:02d}:{ss:02d}",
            "seconds": float(sec),
            "text": text,
        })
    return cues


# ----------------------------------------------------------------------
# HTTP Request Handler
# ----------------------------------------------------------------------

class LocalShelfAPIHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        if os.environ.get("LOCALSHELF_HTTP_LOG"):
            super().log_message(fmt, *args)

    def _origin_ok(self):
        origin = self.headers.get("Origin")
        return origin is None or bool(ALLOWED_ORIGIN_RE.match(origin))

    def _send_cors_headers(self):
        origin = self.headers.get("Origin")
        if origin and ALLOWED_ORIGIN_RE.match(origin):
            self.send_header("Access-Control-Allow-Origin", origin)
        # Always emit Vary: Origin so cached thumbnails without Origin are never reused for CORS canvas reads
        self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Range")
        self.send_header("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length, Content-Disposition")

    def do_OPTIONS(self):
        self.send_response(204 if self._origin_ok() else 403)
        self._send_cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _send_json(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._send_cors_headers()
        self.end_headers()
        self.wfile.write(body)

    def _send_text(self, text, content_type, status=200, filename=None):
        body = text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        if filename:
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        self._send_cors_headers()
        self.end_headers()
        self.wfile.write(body)

    def _send_file(self, path, content_type=None, cache=False):
        try:
            size = os.path.getsize(path)
        except OSError:
            self._send_json({"error": "File not reachable (drive offline?)"}, status=404)
            return
        content_type = content_type or mimetypes.guess_type(path)[0] or "application/octet-stream"
        start, end = 0, size - 1
        status = 200
        rng = self.headers.get("Range")
        if rng:
            m = re.match(r"bytes=(\d*)-(\d*)$", rng.strip())
            if m and (m.group(1) or m.group(2)):
                if m.group(1):
                    start = int(m.group(1))
                    end = int(m.group(2)) if m.group(2) else size - 1
                else:
                    start = max(0, size - int(m.group(2)))
                end = min(end, size - 1)
                if start > end or start >= size:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self._send_cors_headers()
                    self.end_headers()
                    return
                status = 206
        length = end - start + 1
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Cache-Control", "max-age=86400" if cache else "no-cache")
        self._send_cors_headers()
        self.end_headers()
        if self.command == "HEAD":
            return
        try:
            with open(path, "rb") as f:
                f.seek(start)
                remaining = length
                while remaining > 0:
                    chunk = f.read(min(1024 * 1024, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def _read_body(self, max_bytes=32 * 1024 * 1024):
        content_length = int(self.headers.get("Content-Length", 0) or 0)
        if content_length > max_bytes:
            return None
        body_bytes = self.rfile.read(content_length) if content_length else b""
        if not body_bytes:
            return {}
        try:
            data = json.loads(body_bytes.decode("utf-8"))
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    # --- GET ---------------------------------------------------------------

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if not self._origin_ok():
            self._send_json({"error": "Origin not allowed"}, status=403)
            return
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)
        q1 = lambda k, d="": query.get(k, [d])[0]
        qdict = {k: v[0] for k, v in query.items() if v}

        try:
            if path == "/api/status":
                caps = transcoder.get_capabilities()
                checklist = catalog_db.get_bird_checklist(TAXONOMY_BY_SCI)
                self._send_json({
                    "status": "ONLINE",
                    "version": VERSION,
                    "platform": sys.platform,
                    "provider": classifier.active_provider if classifier else "UNAVAILABLE",
                    "classifierError": classifier_error,
                    "candidateVocabularySize": len(classifier.ordered_taxa) if classifier else 0,
                    "presenceGateCosine": classifier.PRESENCE_GATE_COSINE if classifier else None,
                    "birdDetectorMode": classifier.detector_mode if classifier else None,
                    "hasExternalDetector": bool(classifier.has_external_detector) if classifier else False,
                    "catalogDir": storage_mgr.catalog_dir,
                    "scan": scanner.get_status(),
                    "roots": len(catalog_db.list_roots()),
                    "ffmpegAvailable": caps["ffmpegAvailable"],
                    "gpuTranscodeBackend": caps["gpuBackend"],
                    "birdSummary": {
                        "totalObservations": checklist["totalObservations"],
                        "confirmedObservations": checklist["confirmedObservations"],
                        "uniqueSpecies": checklist["uniqueSpecies"],
                        "personalPrototypeSpecies": classifier.personal_prototype_count if classifier else 0,
                    },
                })
            elif path == "/api/drives":
                self._send_json(storage_mgr.get_available_drives())
            elif path == "/api/library":
                self._send_json(build_library())
            elif path == "/api/facets":
                self._send_json(get_facets())
            elif path == "/api/map/points":
                self._send_json(query_map_points(qdict))
            elif path == "/api/map/export":
                fmt = q1("format", "gpx").lower()
                if fmt == "kml":
                    self._send_text(
                        export_map_track(qdict, "kml"),
                        "application/vnd.google-earth.kml+xml; charset=utf-8",
                        filename="localshelf_footprints.kml",
                    )
                else:
                    self._send_text(
                        export_map_track(qdict, "gpx"),
                        "application/gpx+xml; charset=utf-8",
                        filename="localshelf_footprints.gpx",
                    )
            elif path == "/api/photos":
                self._send_json(query_photos_paginated(qdict))
            elif path == "/api/photos/timeline":
                self._send_json(get_photo_timeline())
            elif path == "/api/photos/on-this-day":
                self._send_json(get_photos_on_this_day(q1("month") or None, q1("day") or None))
            elif path == "/api/films":
                self._send_json(query_films_paginated(qdict))
            elif path == "/api/series":
                self._send_json(query_series_paginated(qdict))
            elif path == "/api/albums":
                self._send_json(query_albums_paginated(qdict))
            elif path == "/api/music":
                self._send_json(build_library()["music"])
            elif path == "/api/quotes":
                self._send_json(build_library()["quotes"])
            elif path == "/api/anime":
                self._send_json(build_library()["anime"])
            elif path == "/api/collections":
                self._send_json(catalog_db.list_collections())
            elif path == "/api/library/health":
                self._send_json(catalog_db.get_library_health(thumb_dir))
            elif path == "/api/library/duplicates":
                limit = max(1, min(200, int(q1("limit", "60"))))
                self._send_json(catalog_db.find_duplicate_files(limit=limit))
            elif path == "/api/library/similar-photos":
                photos_ro, _ = catalog_db.get_payloads_readonly("photo")
                pool = photos_ro if photos_ro else FIXTURE_PHOTOS
                res = find_visual_similar_photos(
                    catalog_db, pool, thumb_dir, open_image_any, estimate_sharpness, thumb_url,
                    max_hamming=max(1, min(14, int(q1("maxHamming", "6")))),
                    max_scan=max(20, min(2000, int(q1("maxScan", "500")))),
                    folder_filter=q1("folder"),
                    limit_groups=max(5, min(100, int(q1("limit", "40")))),
                )
                self._send_json(res)
            elif path == "/api/catalog/backups":
                self._send_json(catalog_db.list_backups(backup_dir))
            elif path == "/api/system/players":
                self._send_json(discover_external_players())
            elif path == "/api/transcode/capabilities":
                self._send_json(transcoder.get_capabilities())
            elif path == "/api/transcode/presets":
                self._send_json(transcoder.get_presets())
            elif path == "/api/transcode/jobs":
                self._send_json(transcoder.list_jobs())
            elif path == "/api/network":
                nodes = network_mgr.list_nodes()
                self._send_json(nodes)
            elif path == "/api/roots":
                self._send_json(catalog_db.list_roots())
            elif path == "/api/scan/status":
                self._send_json(scanner.get_status())
            elif path == "/api/search":
                limit = max(1, min(200, int(q1("limit", "50"))))
                self._send_json(search_everything(q1("q"), kind_filter=q1("kind"), limit=limit))
            elif path == "/api/birds/taxonomy":
                self._send_json(search_taxonomy(q1("q"), q1("family"), q1("protection"), limit=int(q1("limit", "325"))))
            elif path == "/api/birds/similar":
                aid = q1("assetId")
                if not aid:
                    self._send_json({"error": "assetId is required"}, status=400)
                    return
                limit = max(1, min(40, int(q1("limit", "12"))))
                hits = catalog_db.find_similar_birds(aid, limit=limit)
                for h in hits:
                    tax = TAXONOMY_BY_SCI.get(h.get("scientificName") or "", {})
                    h["commonNameZH"] = tax.get("commonNameZH") or h.get("scientificName")
                    h["commonNameEN"] = tax.get("commonNameEN") or ""
                    h["familyZH"] = tax.get("familyZH") or ""
                    h["protectionLevel"] = tax.get("protectionLevel")
                    h["protectionZH"] = tax.get("protectionZH")
                    h["thumbUrl"] = thumb_url(h["resourceId"], 240) if h.get("resourceId") else None
                self._send_json(hits)
            elif path == "/api/photos/sharpness":
                res = catalog_db.get_resource(q1("id"))
                if not res:
                    self._send_json({"error": "Unknown resource"}, status=404)
                    return
                img = open_image_any(res["file_path"], max_size=1080)
                if img is None:
                    self._send_json({"error": "Unreadable image"}, status=422)
                    return
                self._send_json({"resourceId": res["id"], "sharpnessScore": estimate_sharpness(img)})
            elif path == "/api/birds/batch":
                self._send_json(bird_batch.status())
            elif path == "/api/birds/batch/preview":
                self._send_json(bird_batch.preview(
                    reanalyze=q1("reanalyze") == "true",
                    root_id=q1("rootId") or None,
                    folder=q1("folder") or None,
                    camera=q1("camera") or None,
                    lens=q1("lens") or None,
                    year=q1("year") or None,
                    min_focal=float(q1("minFocalLength", "0") or 0),
                ))
            elif path == "/api/birds/checklist":
                cl = catalog_db.get_bird_checklist(TAXONOMY_BY_SCI)
                for sp in cl["species"]:
                    tax = TAXONOMY_BY_SCI.get(sp["scientificName"], {})
                    sp["protectionLevel"] = tax.get("protectionLevel", "LC")
                    sp["protectionZH"] = tax.get("protectionZH", "")
                    sp["guildZH"] = tax.get("guildZH", "")
                    sp["thumbUrl"] = thumb_url(sp["sampleResourceId"], 320) if sp.get("sampleResourceId") else None
                self._send_json(cl)
            elif path == "/api/birds/export":
                fmt = q1("format", "csv").lower()
                if fmt == "json":
                    obs = catalog_db.list_bird_observations(limit=50000)
                    self._send_text(
                        json.dumps({"exportedAt": time.time(), "count": len(obs), "observations": obs}, ensure_ascii=False, indent=2),
                        "application/json; charset=utf-8",
                        filename="localshelf_bird_observations.json",
                    )
                elif fmt == "ebird":
                    self._send_text(
                        export_birds_ebird_csv(),
                        "text/csv; charset=utf-8",
                        filename="localshelf_ebird_checklist.csv",
                    )
                elif fmt == "birdreport":
                    self._send_text(
                        export_birds_birdreport_csv(),
                        "text/csv; charset=utf-8",
                        filename="localshelf_birdreport_cn.csv",
                    )
                else:
                    self._send_text(
                        export_birds_csv(),
                        "text/csv; charset=utf-8",
                        filename="localshelf_bird_observations.csv",
                    )
            elif path == "/api/birds/observations":
                obs = catalog_db.list_bird_observations(
                    limit=max(1, min(2000, int(q1("limit", "300")))),
                    species=q1("species") or None,
                    family=q1("family") or None,
                    confirmed_only=q1("confirmedOnly") == "true",
                    search=q1("q") or None,
                )
                for o in obs:
                    o["thumbUrl"] = thumb_url(o["resourceId"], 160) if o["resourceId"] else None
                self._send_json(obs)
            elif path == "/api/media":
                res = catalog_db.get_resource(q1("id"))
                if not res:
                    self._send_json({"error": "Unknown resource"}, status=404)
                    return
                self._send_file(res["file_path"])
            elif path == "/api/media/probe":
                res = catalog_db.get_resource(q1("id"))
                if not res:
                    self._send_json({"error": "Unknown resource"}, status=404)
                    return
                fpath = res["file_path"]
                if not os.path.isfile(fpath):
                    self._send_json({"error": "File not reachable"}, status=404)
                    return
                st = os.stat(fpath)
                cached = catalog_db.get_probe_cache(res["id"], st.st_mtime, st.st_size)
                if cached is None:
                    cached = probe_media_file(fpath)
                    if cached is None:
                        self._send_json({"error": "ffprobe unavailable or unreadable media"}, status=422)
                        return
                    catalog_db.set_probe_cache(res["id"], st.st_mtime, st.st_size, cached)
                self._send_json(cached)
            elif path == "/api/thumb":
                res = catalog_db.get_resource(q1("id"))
                if not res:
                    self._send_json({"error": "Unknown resource"}, status=404)
                    return
                try:
                    size = max(64, min(1080, int(q1("size", "480"))))
                except ValueError:
                    size = 480
                cached = make_thumbnail(res["file_path"], thumb_dir, res["id"], size)
                if not cached:
                    self._send_json({"error": "No preview available"}, status=404)
                    return
                self._send_file(cached, "image/jpeg", cache=True)
            elif path == "/api/subtitles.vtt":
                res = catalog_db.get_resource(q1("id"))
                if not res or res["role"] != "subtitle":
                    self._send_json({"error": "Unknown subtitle"}, status=404)
                    return
                self._send_text(subtitles_to_vtt(res["file_path"]), "text/vtt; charset=utf-8")
            elif path == "/api/subtitles/embedded.vtt":
                res = catalog_db.get_resource(q1("id"))
                if not res:
                    self._send_json({"error": "Unknown video resource"}, status=404)
                    return
                stream_idx = max(0, int(q1("stream", "0") or 0))
                vtt = extract_embedded_subtitle_vtt(res["file_path"], stream_idx, subcache_dir, res["id"])
                if not vtt:
                    self._send_json({"error": "Embedded text subtitle unavailable or image-based PGS/VOBSUB"}, status=422)
                    return
                self._send_text(vtt, "text/vtt; charset=utf-8")
            elif path == "/api/playback/state":
                state = catalog_db.get_playback_state(q1("resource_id")) or {"resumeTimeSeconds": 0.0}
                self._send_json(state)
            else:
                self._send_json({"error": "Endpoint not found"}, status=404)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        except Exception as e:
            self._send_json({"error": str(e)}, status=500)

    # --- POST ----------------------------------------------------------------

    def do_POST(self):
        if not self._origin_ok():
            self._send_json({"error": "Origin not allowed"}, status=403)
            return
        path = urllib.parse.urlparse(self.path).path
        body = self._read_body()
        if body is None:
            self._send_json({"error": "Request body too large"}, status=413)
            return
        try:
            if path == "/api/analyze/bird":
                self._analyze_bird(body)
            elif path == "/api/analyze/bird/burst":
                self._analyze_bird_burst(body)
            elif path == "/api/birds/confirm":
                self._confirm_bird(body)
            elif path == "/api/birds/batch":
                if not classifier:
                    self._send_json({"error": f"BioCLIP 2 classifier not ready: {classifier_error}"}, status=503)
                    return
                if body.get("action") == "cancel":
                    bird_batch.cancel.set()
                elif not bird_batch.start(
                    reanalyze=bool(body.get("reanalyze")),
                    mode=body.get("mode") or "fast",
                    root_id=body.get("rootId") or None,
                    folder=body.get("folder") or None,
                    camera=body.get("camera") or None,
                    lens=body.get("lens") or None,
                    year=body.get("year") or None,
                    min_focal=float(body.get("minFocalLength") or 0),
                ):
                    self._send_json({"error": "Bird analysis is already running"}, status=409)
                    return
                self._send_json(bird_batch.status())
            elif path == "/api/curation":
                asset_id = body.get("assetId")
                if not asset_id:
                    self._send_json({"error": "assetId is required"}, status=400)
                    return
                updated = catalog_db.set_curation(
                    asset_id,
                    rating=body["rating"] if "rating" in body else None,
                    favorite=body["favorite"] if "favorite" in body else None,
                    tags=body["tags"] if "tags" in body else None,
                    notes=body["notes"] if "notes" in body else None,
                    watched=body["watched"] if "watched" in body else None,
                )
                self._send_json(updated)
            elif path == "/api/curation/batch":
                asset_ids = body.get("assetIds") or []
                if not isinstance(asset_ids, list) or not asset_ids:
                    self._send_json({"error": "assetIds array is required"}, status=400)
                    return
                count = catalog_db.batch_curate(
                    asset_ids,
                    rating=body["rating"] if "rating" in body else None,
                    favorite=body["favorite"] if "favorite" in body else None,
                    add_tags=body.get("addTags") or None,
                    collection_id=body.get("collectionId") or None,
                )
                self._send_json({"status": "OK", "updatedCount": count})
            elif path == "/api/collections":
                name = (body.get("name") or "").strip()
                if not name:
                    self._send_json({"error": "name is required"}, status=400)
                    return
                col_id = body.get("id") or stable_id("col", name, str(time.time()))
                col = catalog_db.create_collection(col_id, name, body.get("description") or "", body.get("color") or "sky")
                self._send_json(col)
            elif path == "/api/collections/items":
                col_id = body.get("collectionId")
                asset_id = body.get("assetId")
                if not col_id or not asset_id:
                    self._send_json({"error": "collectionId and assetId are required"}, status=400)
                    return
                catalog_db.modify_collection_item(col_id, asset_id, add=(body.get("action") != "remove"))
                self._send_json({"status": "OK"})
            elif path == "/api/collections/export":
                self._export_collection(body)
            elif path == "/api/transcode/jobs":
                self._enqueue_transcode(body)
            elif path == "/api/transcode/jobs/cancel":
                jid = body.get("id")
                res = transcoder.cancel_job(jid) if jid else None
                if not res:
                    self._send_json({"error": "Unknown job"}, status=404)
                    return
                self._send_json(res)
            elif path == "/api/network":
                try:
                    node = network_mgr.save_node(body)
                    self._send_json(node)
                except ValueError as ve:
                    self._send_json({"error": str(ve)}, status=400)
            elif path == "/api/network/test":
                if body.get("id"):
                    try:
                        self._send_json(network_mgr.test_saved_node(body["id"]))
                    except KeyError:
                        self._send_json({"error": "Unknown node"}, status=404)
                else:
                    self._send_json(network_mgr.test_node_config(
                        body.get("type") or "immich", body.get("url") or "", body.get("apiKey") or ""
                    ))
            elif path == "/api/system/reveal":
                self._system_reveal(body)
            elif path == "/api/system/open":
                self._system_open(body)
            elif path == "/api/cache/clear-thumbs":
                freed, removed = 0, 0
                if os.path.isdir(thumb_dir):
                    for fn in os.listdir(thumb_dir):
                        fp = os.path.join(thumb_dir, fn)
                        try:
                            if os.path.isfile(fp):
                                freed += os.path.getsize(fp)
                                os.remove(fp)
                                removed += 1
                        except OSError:
                            pass
                self._send_json({"status": "CLEARED", "filesRemoved": removed, "freedBytes": freed})
            elif path == "/api/catalog/backup":
                bk = catalog_db.create_backup(backup_dir)
                self._send_json({"status": "BACKED_UP", "backup": bk})
            elif path == "/api/catalog/restore":
                fn = (body.get("filename") or "").strip()
                if not fn:
                    self._send_json({"error": "filename is required"}, status=400)
                    return
                try:
                    restored = catalog_db.restore_backup(backup_dir, fn)
                    refresh_personal_prototypes()
                    self._send_json({"status": "RESTORED", **restored})
                except (ValueError, FileNotFoundError) as ve:
                    self._send_json({"error": str(ve)}, status=400)
            elif path == "/api/subtitles/index-embedded":
                res_id = (body.get("resourceId") or "").strip()
                asset_id = (body.get("assetId") or "").strip()
                stream_idx = max(0, int(body.get("stream") or 0))
                res = catalog_db.get_resource(res_id) if res_id else None
                if not res:
                    self._send_json({"error": "Unknown video resource"}, status=404)
                    return
                asset_id = asset_id or res["asset_id"]
                vtt = extract_embedded_subtitle_vtt(res["file_path"], stream_idx, subcache_dir, res["id"])
                if not vtt:
                    self._send_json({"error": "No extractable text subtitle stream found"}, status=422)
                    return
                cues = parse_vtt_cues(vtt)
                pl = catalog_db.get_payload(asset_id) or {}
                film_title = pl.get("title") or os.path.splitext(os.path.basename(res["file_path"]))[0]
                res_idx = catalog_db.index_embedded_film_quotes(asset_id, film_title, cues)
                self._send_json({"status": "INDEXED", **res_idx})
            elif path == "/api/roots":
                self._add_root(body)
            elif path == "/api/roots/rescan":
                root_id = body.get("id")
                force_full = bool(body.get("forceFull", False))
                if root_id == "all":
                    for r in catalog_db.list_roots():
                        scanner.request_scan(r["id"], force_full=force_full)
                elif not root_id or not catalog_db.get_root(root_id):
                    self._send_json({"error": "Unknown root"}, status=404)
                    return
                else:
                    scanner.request_scan(root_id, force_full=force_full)
                self._send_json({"status": "QUEUED", "scan": scanner.get_status()})
            elif path == "/api/playback/state":
                res_id = body.get("resourceId")
                if res_id:
                    catalog_db.update_playback_state(res_id, body.get("assetId", ""), float(body.get("resumeTimeSeconds", 0.0)))
                    self._send_json({"status": "SAVED"})
                else:
                    self._send_json({"error": "resourceId required"}, status=400)
            else:
                self._send_json({"error": "Endpoint not found"}, status=404)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass
        except Exception as e:
            self._send_json({"error": str(e)}, status=500)

    def do_DELETE(self):
        if not self._origin_ok():
            self._send_json({"error": "Origin not allowed"}, status=403)
            return
        parsed = urllib.parse.urlparse(self.path)
        query = urllib.parse.parse_qs(parsed.query)
        q1 = lambda k, d="": query.get(k, [d])[0]
        try:
            if parsed.path == "/api/roots":
                root_id = q1("id")
                if not catalog_db.get_root(root_id):
                    self._send_json({"error": "Unknown root"}, status=404)
                    return
                if scanner.get_status().get("rootId") == root_id:
                    self._send_json({"error": "This folder is being scanned; try again when it finishes"}, status=409)
                    return
                catalog_db.remove_root(root_id)
                self._send_json({"status": "REMOVED"})
            elif parsed.path == "/api/birds/observations":
                obs_id = q1("id") or None
                asset_id = q1("assetId") or None
                if not obs_id and not asset_id:
                    self._send_json({"error": "id or assetId is required"}, status=400)
                    return
                catalog_db.delete_bird_observation(obs_id=obs_id, asset_id=asset_id)
                self._send_json({"status": "DELETED"})
            elif parsed.path == "/api/collections":
                col_id = q1("id")
                if not col_id:
                    self._send_json({"error": "id is required"}, status=400)
                    return
                catalog_db.delete_collection(col_id)
                self._send_json({"status": "DELETED"})
            elif parsed.path == "/api/network":
                nid = q1("id")
                if not nid:
                    self._send_json({"error": "id is required"}, status=400)
                    return
                network_mgr.delete_node(nid)
                self._send_json({"status": "DELETED"})
            elif parsed.path == "/api/transcode/jobs":
                jid = q1("id")
                if not jid:
                    self._send_json({"error": "id is required"}, status=400)
                    return
                try:
                    ok = transcoder.remove_job(jid)
                    if not ok:
                        self._send_json({"error": "Unknown job"}, status=404)
                        return
                    self._send_json({"status": "DELETED"})
                except RuntimeError as re_err:
                    self._send_json({"error": str(re_err)}, status=409)
            else:
                self._send_json({"error": "Endpoint not found"}, status=404)
        except Exception as e:
            self._send_json({"error": str(e)}, status=500)

    # --- Actions -------------------------------------------------------------

    def _add_root(self, body):
        raw = (body.get("path") or "").strip().strip('"')
        if not raw:
            self._send_json({"error": "path is required"}, status=400)
            return
        folder = os.path.abspath(storage_mgr.normalize_windows_path(raw) if os.name == "nt" else raw)
        if not os.path.isdir(folder):
            self._send_json({"error": f"Not a folder: {folder}"}, status=400)
            return
        catalog_norm = os.path.normcase(os.path.abspath(storage_mgr.catalog_dir))
        folder_norm = os.path.normcase(folder)
        if folder_norm.startswith(catalog_norm):
            self._send_json({"error": "The catalog folder cannot be added as a library"}, status=400)
            return
        for r in catalog_db.list_roots():
            existing = os.path.normcase(r["path"]).rstrip("\\/") + os.sep
            if (folder_norm.rstrip("\\/") + os.sep).startswith(existing):
                self._send_json({"error": f"Already covered by library folder {r['path']}"}, status=409)
                return
        root_id = stable_id("root", folder)
        root = catalog_db.add_root(root_id, folder)
        scanner.request_scan(root["id"])
        self._send_json({"status": "ADDED", "root": {"id": root["id"], "path": folder}, "scan": scanner.get_status()})

    def _resolve_bird_source(self, body):
        """Returns (asset_id, resource_id, file_path) for the image to analyze."""
        if body.get("resourceId"):
            res = catalog_db.get_resource(body["resourceId"])
            if res:
                return res["asset_id"], res["id"], res["file_path"]
        if body.get("assetId"):
            resources = catalog_db.get_resources_for_asset(body["assetId"])
            order = {"primaryOriginal": 0, "birdSource": 1, "alternateEdition": 2, "rawComponent": 3}
            resources = [r for r in resources if r["role"] in order]
            if resources:
                r = sorted(resources, key=lambda r: order[r["role"]])[0]
                return r["asset_id"], r["id"], r["file_path"]
        if body.get("imageBase64"):
            raw_b64 = body["imageBase64"]
            if "," in raw_b64:
                raw_b64 = raw_b64.split(",", 1)[1]
            data = base64.b64decode(raw_b64)
            digest = hashlib.sha1(data).hexdigest()[:16]
            fname = os.path.basename(body.get("filename") or f"upload_{digest}.jpg")
            ext = os.path.splitext(fname)[1].lower()
            if ext not in IMAGE_EXTENSIONS:
                ext = ".jpg"
            os.makedirs(upload_dir, exist_ok=True)
            safe_name = f"{digest}_{re.sub(r'[^A-Za-z0-9._-]+', '_', os.path.splitext(fname)[0])[:40]}{ext}"
            img_path = os.path.join(upload_dir, safe_name)
            if not os.path.exists(img_path):
                with open(img_path, "wb") as f:
                    f.write(data)
            res_id = resource_id(img_path)
            asset_id = stable_id("uploaded_photo", img_path)
            catalog_db.insert_asset(asset_id, "photo", fname, time.time(), None)
            catalog_db.insert_resource(res_id, asset_id, img_path, "birdSource", len(data))
            return asset_id, res_id, img_path
        img_path = body.get("imagePath")
        if img_path:
            img_path = os.path.abspath(img_path)
            if os.path.splitext(img_path)[1].lower() not in IMAGE_EXTENSIONS | RAW_EXTENSIONS:
                raise ValueError("Unsupported image type")
            if not os.path.isfile(img_path):
                raise FileNotFoundError(f"Image not found: {img_path}")
            res_id = resource_id(img_path)
            existing = catalog_db.get_resource(res_id)
            if existing:
                return existing["asset_id"], res_id, img_path
            asset_id = stable_id("picked_photo", img_path)
            catalog_db.insert_asset(asset_id, "photo", os.path.basename(img_path), os.path.getmtime(img_path), None)
            catalog_db.insert_resource(res_id, asset_id, img_path, "birdSource", os.path.getsize(img_path))
            return asset_id, res_id, img_path
        return None, None, None

    def _analyze_bird(self, body):
        if not classifier:
            self._send_json({"error": f"BioCLIP 2 classifier not ready: {classifier_error}"}, status=503)
            return
        try:
            asset_id, res_id, img_path = self._resolve_bird_source(body)
        except (ValueError, FileNotFoundError) as e:
            self._send_json({"error": str(e)}, status=400)
            return
        if not img_path:
            self._send_json({"error": "assetId, resourceId, imagePath, or imageBase64 is required"}, status=400)
            return
        mode = body.get("mode") or "smart"
        crop = body.get("crop")
        gate_override = body.get("presenceGateCosine")
        if gate_override is not None:
            try:
                gate_override = max(0.50, min(0.90, float(gate_override)))
            except (TypeError, ValueError):
                gate_override = None
        use_personal = bool(body.get("usePersonalPrototypes", True))
        res = analyze_bird_image(
            asset_id, res_id, img_path,
            bypass_gate=bool(body.get("bypassGate", False)),
            mode=mode,
            crop=crop,
            presence_gate_cosine=gate_override,
            use_personal_prototypes=use_personal,
        )
        if res is None:
            self._send_json({"error": "Could not decode image (no embedded preview in RAW?)"}, status=422)
            return
        self._send_json(res)

    def _analyze_bird_burst(self, body):
        if not classifier:
            self._send_json({"error": f"BioCLIP 2 classifier not ready: {classifier_error}"}, status=503)
            return
        burst_id = (body.get("burstGroupId") or "").strip()
        asset_ids = list(body.get("assetIds") or [])
        if burst_id and not asset_ids:
            all_photos, _ = catalog_db.get_payloads("photo")
            matched = [p for p in all_photos if p.get("burstGroupId") == burst_id]
            matched.sort(key=lambda x: (x.get("takenAt") or 0, x.get("filename") or ""))
            asset_ids = [p["assetId"] for p in matched[:8]]
        if not asset_ids:
            self._send_json({"error": "burstGroupId or assetIds is required"}, status=400)
            return
        frames_meta = []
        imgs = []
        for aid in asset_ids[:8]:
            a_id, r_id, path = self._resolve_bird_source({"assetId": aid})
            if not path:
                continue
            img = open_image_any(path, max_size=1080)
            if img is None:
                continue
            pl = catalog_db.get_payload(a_id) or {}
            frames_meta.append({
                "assetId": a_id,
                "resourceId": r_id,
                "filename": pl.get("filename") or os.path.basename(path),
                "thumbUrl": thumb_url(r_id, 320),
                "imageUrl": thumb_url(r_id, 1080),
            })
            imgs.append(img.convert("RGB"))
        if not imgs:
            self._send_json({"error": "No decodable images found in burst"}, status=422)
            return
        started = time.time()
        use_personal = bool(body.get("usePersonalPrototypes", True))
        with classifier_lock:
            res = classifier.classify_burst(imgs, use_personal_prototypes=use_personal)
        emb_vec = res.pop("_embedding", None)
        res["inferenceMs"] = int((time.time() - started) * 1000)
        res["burstGroupId"] = burst_id or None
        for idx, fr in enumerate(res.get("burstFrames") or []):
            if idx < len(frames_meta):
                fr.update(frames_meta[idx])
        keeper_idx = res.get("bestKeeperIndex", 0)
        if keeper_idx < len(frames_meta):
            km = frames_meta[keeper_idx]
            res["bestKeeperAssetId"] = km["assetId"]
            res["assetId"] = km["assetId"]
            res["resourceId"] = km["resourceId"]
            res["filename"] = km["filename"]
            res["imageUrl"] = km["imageUrl"]
            if emb_vec is not None:
                sci_e = res["emittedScientificName"] if res["emittedState"] == "SPECIES_CANDIDATE" else None
                catalog_db.upsert_bird_embedding(km["assetId"], emb_vec, scientific_name=sci_e)
        self._send_json(res)

    def _confirm_bird(self, body):
        asset_id = body.get("assetId")
        if not asset_id:
            self._send_json({"error": "assetId is required"}, status=400)
            return
        if not catalog_db.asset_exists(asset_id):
            self._send_json({"error": "Unknown asset"}, status=404)
            return

        # Allow explicit dismissal of false positives ("Not a bird")
        if body.get("notABird"):
            catalog_db.delete_bird_observation(asset_id=asset_id)
            catalog_db.log_bird_analysis(asset_id, "NO_BIRD_DETECTED", time.time())
            refresh_personal_prototypes()
            self._send_json({"status": "DISMISSED"})
            return

        sci = (body.get("scientificName") or "").strip()
        if not sci:
            self._send_json({"error": "scientificName is required"}, status=400)
            return
        tax = get_taxon_info(sci)
        zh = body.get("commonNameZH") or tax.get("commonNameZH")
        en = body.get("commonNameEN") or tax.get("commonNameEN")
        fam = body.get("family") or tax.get("family")
        fam_zh = body.get("familyZH") or tax.get("familyZH")
        order = body.get("order") or tax.get("order")
        notes = (body.get("notes") or "").strip()
        crop = body.get("crop")
        now = time.time()

        target_assets = [asset_id]
        # Optional burst propagation: confirm the same species across all photos in the rapid shutter burst!
        if body.get("applyToBurst"):
            p = catalog_db.get_payload(asset_id)
            burst_id = p.get("burstGroupId") if p else None
            if burst_id:
                all_photos, _ = catalog_db.get_payloads("photo")
                for ph in all_photos:
                    if ph.get("burstGroupId") == burst_id and ph["assetId"] not in target_assets:
                        target_assets.append(ph["assetId"])

        for aid in target_assets:
            catalog_db.insert_bird_observation(
                f"{aid}:confirmed", aid, sci, zh, en, fam, "USER_CONFIRMED",
                float(body.get("confidence") or 1.0), float(body.get("logit") or 0.0), now,
                extra={
                    "notes": notes,
                    "crop": crop if aid == asset_id else None,
                    "inferenceMode": "user_confirmed",
                    "order": order,
                    "familyZH": fam_zh,
                    "confidenceTier": "CONFIRMED",
                },
            )
            catalog_db.log_bird_analysis(aid, "USER_CONFIRMED", now)
            catalog_db.mark_bird_embedding_confirmed(aid, sci)

        # Ensure primary confirmed asset has a 768-dim visual embedding so Few-Shot Personal Prototype kicks in right away
        if classifier:
            try:
                existing_grouped = catalog_db.get_confirmed_species_embeddings()
                if sci not in existing_grouped:
                    _, _, img_path = self._resolve_bird_source({"assetId": asset_id})
                    if img_path:
                        img = open_image_any(img_path, max_size=720)
                        if img is not None:
                            with classifier_lock:
                                r_emb = classifier.classify(img.convert("RGB"), mode="fast", crop=crop, return_embedding=True)
                            vec = r_emb.get("_embedding")
                            if vec is not None:
                                catalog_db.upsert_bird_embedding(asset_id, vec, scientific_name=sci, confirmed=True)
            except Exception:
                pass
        proto_count = refresh_personal_prototypes()
        self._send_json({
            "status": "CONFIRMED",
            "confirmedCount": len(target_assets),
            "personalPrototypeSpecies": proto_count,
        })

    def _export_collection(self, body):
        """ADR-001 safe read-only export: copies collection primary files into LocalShelfCatalog/exports/."""
        col_id = (body.get("collectionId") or "").strip()
        if not col_id:
            self._send_json({"error": "collectionId is required"}, status=400)
            return
        cols = {c["id"]: c for c in catalog_db.list_collections()}
        col = cols.get(col_id)
        if not col:
            self._send_json({"error": "Unknown collection"}, status=404)
            return
        asset_ids = sorted(catalog_db.get_collection_asset_ids(col_id))
        if not asset_ids:
            self._send_json({"error": "Collection is empty"}, status=400)
            return
        safe_name = re.sub(r"[^A-Za-z0-9\u4e00-\u9fff._-]+", "_", col["name"]).strip("_")[:48] or "collection"
        out_dir = os.path.join(storage_mgr.catalog_dir, "exports", f"collection_{safe_name}_{col_id[-6:]}")
        os.makedirs(out_dir, exist_ok=True)
        exported = 0
        total_bytes = 0
        order = {"primaryOriginal": 0, "birdSource": 1, "audioTrack": 2, "alternateEdition": 3, "rawComponent": 4}
        for aid in asset_ids:
            resources = [r for r in catalog_db.get_resources_for_asset(aid) if r["role"] in order]
            if not resources:
                continue
            r = sorted(resources, key=lambda x: order[x["role"]])[0]
            src = r["file_path"]
            if not os.path.isfile(src):
                continue
            fname = os.path.basename(src)
            dst = os.path.join(out_dir, fname)
            if os.path.exists(dst):
                stem, ext = os.path.splitext(fname)
                dst = os.path.join(out_dir, f"{stem}_{r['id'][:6]}{ext}")
            shutil.copy2(src, dst)
            exported += 1
            total_bytes += os.path.getsize(dst)
        self._send_json({
            "status": "EXPORTED",
            "collectionId": col_id,
            "collectionName": col["name"],
            "exportedCount": exported,
            "totalBytes": total_bytes,
            "outputDir": out_dir,
        })

    def _enqueue_transcode(self, body):
        preset_id = body.get("presetId")
        if not preset_id:
            self._send_json({"error": "presetId is required"}, status=400)
            return
        source_path = body.get("sourcePath")
        asset_id = body.get("assetId")
        res_id = body.get("resourceId")
        title = body.get("title")
        if not source_path and res_id:
            res = catalog_db.get_resource(res_id)
            if not res:
                self._send_json({"error": "Unknown resource"}, status=404)
                return
            source_path = res["file_path"]
            asset_id = asset_id or res["asset_id"]
        if not source_path:
            self._send_json({"error": "resourceId or sourcePath is required"}, status=400)
            return
        try:
            job = transcoder.enqueue_job(
                source_path=source_path,
                preset_id=preset_id,
                title=title,
                asset_id=asset_id,
                resource_id=res_id,
                output_dir=body.get("outputDir") or None,
            )
            self._send_json(job)
        except (ValueError, FileNotFoundError) as e:
            self._send_json({"error": str(e)}, status=400)
        except RuntimeError as e:
            self._send_json({"error": str(e)}, status=503)

    def _resolve_allowed_path(self, body):
        if body.get("resourceId"):
            res = catalog_db.get_resource(body["resourceId"])
            if res:
                return res["file_path"]
        p = body.get("path")
        if p:
            ap = os.path.abspath(p)
            if _is_path_allowed_for_os_action(ap):
                return ap
            raise PermissionError("Path is outside registered library roots and catalog")
        return None

    def _system_reveal(self, body):
        try:
            target = self._resolve_allowed_path(body)
        except PermissionError as e:
            self._send_json({"error": str(e)}, status=403)
            return
        if not target or not os.path.exists(target):
            self._send_json({"error": "File or folder not found"}, status=404)
            return
        if os.name == "nt":
            if os.path.isdir(target):
                subprocess.Popen(["explorer", target])
            else:
                subprocess.Popen(["explorer", f"/select,{target}"])
            self._send_json({"status": "REVEALED", "path": target})
        else:
            self._send_json({"status": "UNSUPPORTED_OS", "path": target})

    def _system_open(self, body):
        try:
            target = self._resolve_allowed_path(body)
        except PermissionError as e:
            self._send_json({"error": str(e)}, status=403)
            return
        if not target or not os.path.isfile(target):
            self._send_json({"error": "File not found"}, status=404)
            return
        player_id = (body.get("player") or "default").lower()
        start_sec = float(body.get("startSeconds") or 0.0)
        players = {p["id"]: p for p in discover_external_players()}
        chosen = players.get(player_id)
        if chosen and chosen.get("path"):
            cmd = [chosen["path"]]
            if player_id == "mpv" and start_sec > 1.0:
                cmd.append(f"--start={int(start_sec)}")
            elif player_id == "vlc" and start_sec > 1.0:
                cmd.append(f"--start-time={int(start_sec)}")
            cmd.append(target)
            subprocess.Popen(cmd, creationflags=SUBPROCESS_FLAGS)
            self._send_json({"status": "LAUNCHED", "player": chosen["name"], "path": target})
            return
        if os.name == "nt":
            os.startfile(target)
            self._send_json({"status": "LAUNCHED", "player": "Windows Default App", "path": target})
        else:
            self._send_json({"error": "No player available"}, status=400)


def _prewarm_caches():
    """Warms 70k+ photo payload, facets, and timeline hot caches in the background after boot."""
    try:
        t0 = time.perf_counter()
        catalog_db.get_payloads_readonly("photo")
        get_facets()
        get_photo_timeline()
        print(f"Hot caches pre-warmed in {(time.perf_counter() - t0) * 1000:.0f} ms", flush=True)
    except Exception:
        pass


def run_server(port=48201):
    server = ThreadingHTTPServer(("127.0.0.1", port), LocalShelfAPIHandler)
    server.daemon_threads = True
    threading.Thread(target=_prewarm_caches, daemon=True, name="cache-prewarm").start()
    print(f"LocalShelf Windows Engine v{VERSION} listening on http://127.0.0.1:{port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 48201
    run_server(port)
