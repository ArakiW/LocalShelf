#!/usr/bin/env python3
"""
Windows/backend/api/catalog_queries.py

Read-only catalog enrichment, paginated studio queries, facets, timeline/memories,
creators aggregation, and unified search for LocalShelf Windows (v1.4.0).
"""

import os
import time
from collections import Counter, defaultdict
from typing import Dict, List, Optional, Tuple

from api.geo_service import build_travel_pins, get_geo_photos_base
from api.http_utils import (
    parse_float_param,
    parse_int_param,
    parse_optional_int_param,
    safe_localtime,
    safe_strftime,
    safe_year_bounds,
)
from core.library_scanner import edition_group_key, is_camera_clip_filename, thumb_url
from core.sample_library import get_sample_library
from models.bioclip2_onnx import TAXONOMY_BY_SCI


def enrich_photo(
    p: Dict,
    observations: Dict[str, Dict],
    curations: Dict[str, Dict],
    memberships: Optional[Dict[str, List[str]]] = None,
) -> Dict:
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


def enrich_film(
    f: Dict,
    curations: Dict[str, Dict],
    playback_states: Dict[str, float],
    edition_map: Optional[Dict[str, List[Dict]]] = None,
    memberships: Optional[Dict[str, List[str]]] = None,
) -> Dict:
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


def get_photo_timeline(state) -> Dict:
    """Returns Year -> Month photo counts across all 70k+ photos, version-cached (<1ms!)."""
    ver = state.catalog_db.get_versions()["payload"]
    with state.cache_lock:
        if state.timeline_cache["key"] == ver and state.timeline_cache["data"] is not None:
            return state.timeline_cache["data"]

    real_photos, _ = state.catalog_db.get_payloads_readonly("photo")
    src = real_photos if real_photos else state.fixture_photos
    ym_counts: Dict[str, Counter] = defaultdict(Counter)
    for p in src:
        dt = safe_localtime(p.get("takenAt"))
        if dt is not None:
            ym_counts[str(dt.year)][dt.month] += 1
    years = []
    for yr in sorted(ym_counts.keys(), reverse=True):
        months = [{"month": m, "count": ym_counts[yr][m]} for m in range(12, 0, -1) if ym_counts[yr][m] > 0]
        years.append({"year": yr, "total": sum(ym_counts[yr].values()), "months": months})
    out = {"years": years, "totalPhotos": len(src)}
    with state.cache_lock:
        state.timeline_cache["key"] = ver
        state.timeline_cache["data"] = out
    return out


def get_photos_on_this_day(state, q_params: Dict[str, str]) -> Dict:
    """Returns 'On This Day' (那年今日) photo memories across previous years."""
    now_lt = time.localtime()
    target_m = parse_optional_int_param(q_params, "month", min_val=1, max_val=12) or now_lt.tm_mon
    target_d = parse_optional_int_param(q_params, "day", min_val=1, max_val=31) or now_lt.tm_mday
    real_photos, _ = state.catalog_db.get_payloads_readonly("photo")
    if not real_photos:
        return {"month": target_m, "day": target_d, "total": 0, "years": []}

    observations = state.catalog_db.get_bird_observations()
    curations = state.catalog_db.get_all_curations()
    by_year: Dict[int, List[Dict]] = defaultdict(list)
    near_by_year: Dict[int, List[Dict]] = defaultdict(list)
    for p in real_photos:
        dt = safe_localtime(p.get("takenAt"))
        if dt is None:
            continue
        if dt.month == target_m and dt.day == target_d:
            by_year[dt.year].append(p)
        elif dt.month == target_m and abs(dt.day - target_d) <= 2:
            near_by_year[dt.year].append(p)

    exact = bool(by_year)
    chosen = by_year if exact else near_by_year
    years_out = []
    total = 0
    for yr in sorted(chosen.keys(), reverse=True):
        items = [enrich_photo(dict(p), observations, curations) for p in chosen[yr][:12]]
        total += len(chosen[yr])
        years_out.append(
            {
                "year": yr,
                "yearsAgo": max(0, now_lt.tm_year - yr),
                "count": len(chosen[yr]),
                "photos": items,
            }
        )
    return {
        "month": target_m,
        "day": target_d,
        "exactMatch": exact,
        "total": total,
        "years": years_out[:12],
    }


def build_creators(films: List[Dict], series: List[Dict]) -> List[Dict]:
    people = defaultdict(
        lambda: {"works": [], "work_objs": [], "genres": Counter(), "role": "Director / 导演"}
    )
    for f in films:
        for d in f.get("directors") or []:
            people[d]["works"].append(f["title"])
            people[d]["work_objs"].append(
                {
                    "assetId": f.get("assetId"),
                    "title": f["title"],
                    "kind": "film",
                    "year": f.get("year"),
                    "quality": f.get("quality") or f.get("container"),
                    "hdr": f.get("hdr"),
                    "edition": f.get("edition"),
                    "poster": f.get("poster"),
                    "genres": (f.get("genres") or [])[:3],
                }
            )
            people[d]["genres"].update(f.get("genres") or [])
    for s in series:
        # BUG-14 fix: read `episodesCount` (canonical scanner/sample field) before len(episodes)
        ep_count = s.get("episodesCount") or len(s.get("episodes") or [])
        for st in s.get("studios") or []:
            people[st]["works"].append(s["title"])
            people[st]["work_objs"].append(
                {
                    "assetId": s.get("assetId") or s.get("id"),
                    "title": s["title"],
                    "kind": "series",
                    "year": s.get("year"),
                    "quality": f"{ep_count} EP",
                    "hdr": None,
                    "edition": "Series",
                    "poster": s.get("poster"),
                    "genres": [s["genre"]] if s.get("genre") else [],
                }
            )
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
        creators.append(
            {
                "name": name,
                "role": info["role"],
                "worksCount": len(works),
                "topGenres": [g for g, _ in info["genres"].most_common(4)] or ["—"],
                "notableWorks": works[:10],
                "works": dedup_objs[:12],
            }
        )
    creators.sort(key=lambda c: -c["worksCount"])
    return creators[:40]


def get_facets(state) -> Dict:
    vers = state.catalog_db.get_versions()
    roots = state.catalog_db.list_roots()
    # Include root IDs in cache key so add_root/remove_root never serve stale facets (CACHE-01)
    cache_key = (vers["payload"], vers["bird"], tuple(r["id"] for r in roots))
    with state.cache_lock:
        if state.facets_cache["key"] == cache_key and state.facets_cache["data"] is not None:
            return state.facets_cache["data"]

    photos, _ = state.catalog_db.get_payloads_readonly("photo")
    films, _ = state.catalog_db.get_payloads_readonly("film")
    albums, _ = state.catalog_db.get_payloads_readonly("album")
    observations = state.catalog_db.get_bird_observations()

    photo_folders: Counter = Counter()
    cameras: Counter = Counter()
    lenses: Counter = Counter()
    years: Counter = Counter()
    species_c: Counter = Counter()
    telephoto_200 = 0
    telephoto_100 = 0

    source_photos = photos if photos else state.fixture_photos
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
        yr = safe_strftime(p.get("takenAt"), "%Y")
        if yr:
            years[yr] += 1
        obs = observations.get(p["assetId"])
        if obs and obs.get("scientificName"):
            lbl = (
                obs.get("commonNameZH")
                or TAXONOMY_BY_SCI.get(obs["scientificName"], {}).get("commonNameZH")
                or obs["scientificName"]
            )
            species_c[(obs["scientificName"], lbl)] += 1

    geo_base, geo_is_sample = get_geo_photos_base(state)
    cities_c: Counter = Counter()
    if not geo_is_sample:
        for g in geo_base:
            if g.get("cityZH"):
                cities_c[g["cityZH"]] += 1

    film_containers: Counter = Counter()
    film_qualities: Counter = Counter()
    film_folders: Counter = Counter()
    movie_count = 0
    clip_count = 0
    for f in films:
        if f.get("container"):
            film_containers[f["container"]] += 1
        if f.get("quality"):
            film_qualities[f["quality"]] += 1
        folder = f.get("folder") or (
            os.path.basename((f.get("folderPath") or "").rstrip("\\/")) if f.get("folderPath") else ""
        )
        if folder:
            film_folders[folder] += 1
        is_clip = (
            f.get("isCameraClip")
            if "isCameraClip" in f
            else is_camera_clip_filename(f.get("filename") or "")
        )
        if is_clip:
            clip_count += 1
        else:
            movie_count += 1

    music_genres: Counter = Counter()
    music_formats: Counter = Counter()
    for a in albums:
        if a.get("genre") and a["genre"] != "—":
            for g in str(a["genre"]).split("/"):
                gs = g.strip()
                if gs:
                    music_genres[gs] += 1
        if a.get("format"):
            music_formats[a["format"].split(" ")[0]] += 1

    out = {
        "roots": [
            {"id": r["id"], "path": r["path"], "label": os.path.basename(r["path"].rstrip("\\/")) or r["path"]}
            for r in roots
        ],
        "photoFolders": [{"value": k, "count": v} for k, v in photo_folders.most_common(80)],
        "photoCities": [{"value": k, "count": v} for k, v in cities_c.most_common(60)],
        "cameras": [{"value": k, "count": v} for k, v in cameras.most_common(40)],
        "lenses": [{"value": k, "count": v} for k, v in lenses.most_common(40)],
        "photoYears": [{"value": k, "count": v} for k, v in sorted(years.items(), reverse=True)],
        "telephoto100Count": telephoto_100,
        "telephoto200Count": telephoto_200,
        "birdSpecies": [
            {"scientificName": k[0], "commonNameZH": k[1], "count": v} for k, v in species_c.most_common(100)
        ],
        "filmContainers": [{"value": k, "count": v} for k, v in film_containers.most_common(20)],
        "filmQualities": [{"value": k, "count": v} for k, v in film_qualities.most_common(20)],
        "filmFolders": [{"value": k, "count": v} for k, v in film_folders.most_common(60)],
        "movieCount": movie_count,
        "clipCount": clip_count,
        "musicGenres": [{"value": k, "count": v} for k, v in music_genres.most_common(40)],
        "musicFormats": [{"value": k, "count": v} for k, v in music_formats.most_common(20)],
    }
    with state.cache_lock:
        state.facets_cache["key"] = cache_key
        state.facets_cache["data"] = out
    return out


def query_photos_paginated(state, q_params: Dict[str, str]) -> Dict:
    """Zero-copy 70k+ photo pagination: filters read-only cached payloads, enriches ONLY the requested page!"""
    q = (q_params.get("q") or "").strip().lower()
    folder = (q_params.get("folder") or "").strip()
    root_id = (q_params.get("rootId") or "").strip()
    camera = (q_params.get("camera") or "").strip()
    lens = (q_params.get("lens") or "").strip()
    year = (q_params.get("year") or "").strip()
    month_int = parse_optional_int_param(q_params, "month", min_val=1, max_val=12) or 0
    city_zh = (q_params.get("cityZH") or "").strip()
    min_focal = parse_float_param(q_params, "minFocalLength", 0.0, min_val=0.0)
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
    min_rating = parse_int_param(q_params, "minRating", 0, min_val=0, max_val=5)
    sort = q_params.get("sort") or "date_desc"
    page = parse_int_param(q_params, "page", 1, min_val=1)
    page_size = parse_int_param(q_params, "pageSize", 60, min_val=1, max_val=200)

    real_photos, real_total = state.catalog_db.get_payloads_readonly("photo")
    is_sample = real_total == 0
    photos = real_photos if real_photos else state.fixture_photos
    observations = state.catalog_db.get_bird_observations()
    curations = state.catalog_db.get_all_curations()
    memberships = state.catalog_db.get_all_collection_memberships()
    analyzed = state.catalog_db.analyzed_bird_assets() if unanalyzed_only else set()
    col_ids = state.catalog_db.get_collection_asset_ids(collection_id) if collection_id else None

    city_ids = None
    if city_zh:
        geo_base, _ = get_geo_photos_base(state)
        city_ids = {g["assetId"] for g in geo_base if g.get("cityZH") == city_zh}

    no_filters = not (
        q
        or folder
        or root_id
        or camera
        or lens
        or year
        or month_int
        or city_zh
        or min_focal > 0
        or species
        or burst_group
        or collection_id
        or has_raw
        or has_bird
        or confirmed_only
        or unanalyzed_only
        or has_gps
        or favorite_only
        or burst_only
        or min_rating > 0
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

    # Precompute timestamp bounds for fast year/month filtering without strftime() per photo
    ts_lo, ts_hi = None, None
    if year and year.isdigit():
        bounds = safe_year_bounds(int(year), month_int)
        if bounds is not None:
            ts_lo, ts_hi = bounds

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
            if ta is None or ta < ts_lo or ta >= ts_hi:
                continue
        elif month_int:
            dt = safe_localtime(p.get("takenAt"))
            if dt is None or dt.month != month_int:
                continue
        if min_focal > 0:
            fl = p.get("focalLength")
            if not fl:
                continue
            try:
                if float(fl) < min_focal:
                    continue
            except (TypeError, ValueError):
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
            hay = " ".join(
                str(x)
                for x in [
                    p.get("title"),
                    p.get("filename"),
                    p.get("folder"),
                    p.get("camera"),
                    p.get("lens"),
                    sci,
                    (obs.get("commonNameZH") if obs else None) or tax.get("commonNameZH"),
                    tax.get("commonNameEN"),
                    tax.get("familyZH"),
                    " ".join(cur.get("tags") or []) if cur else None,
                    cur.get("notes") if cur else None,
                    obs.get("notes") if obs else None,
                ]
                if x
            ).lower()
            if q not in hay:
                continue
        filtered.append(p)

    # PERF-03: `photos` from `get_payloads_readonly("photo")` is already ordered by takenAt DESC;
    # only re-sort when a non-default sort order is requested (or for sample fixtures).
    if sort == "date_asc":
        filtered.sort(key=lambda x: x.get("takenAt") or 0)
    elif sort == "name_asc":
        filtered.sort(key=lambda x: (x.get("filename") or "").lower())
    elif sort == "confidence_desc":
        filtered.sort(
            key=lambda x: ((observations.get(x["assetId"]) or {}).get("confidence") or -1, x.get("takenAt") or 0),
            reverse=True,
        )
    elif sort == "rating_desc":
        filtered.sort(
            key=lambda x: (
                (curations.get(x["assetId"]) or {}).get("rating") or 0,
                int(bool((curations.get(x["assetId"]) or {}).get("favorite"))),
                x.get("takenAt") or 0,
            ),
            reverse=True,
        )
    elif is_sample:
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


def query_films_paginated(state, q_params: Dict[str, str]) -> Dict:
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
    min_rating = parse_int_param(q_params, "minRating", 0, min_val=0, max_val=5)
    collection_id = (q_params.get("collectionId") or "").strip()
    sort = q_params.get("sort") or "date_desc"
    page = parse_int_param(q_params, "page", 1, min_val=1)
    page_size = parse_int_param(q_params, "pageSize", 48, min_val=1, max_val=200)

    real_films, real_total = state.catalog_db.get_payloads_readonly("film")
    is_sample = real_total == 0
    films = real_films if real_films else get_sample_library()["films"]
    curations = state.catalog_db.get_all_curations()
    playback = state.catalog_db.get_all_playback_states()
    memberships = state.catalog_db.get_all_collection_memberships()
    col_ids = state.catalog_db.get_collection_asset_ids(collection_id) if collection_id else None

    edition_map: Dict[str, List[Dict]] = defaultdict(list)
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
        f_folder = f.get("folder") or (
            os.path.basename((f.get("folderPath") or "").rstrip("\\/")) if f.get("folderPath") else ""
        )
        if folder and f_folder != folder:
            continue
        is_clip = (
            f.get("isCameraClip")
            if "isCameraClip" in f
            else is_camera_clip_filename(f.get("filename") or f.get("title") or "")
        )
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
            hay = " ".join(
                str(x)
                for x in [
                    f.get("title"),
                    f.get("originalTitle"),
                    f.get("filename"),
                    f_folder,
                    f.get("plot"),
                    f.get("edition"),
                    " ".join(f.get("directors") or []),
                    " ".join(f.get("actors") or []),
                    " ".join(f.get("genres") or []),
                    " ".join(cur.get("tags") or []) if cur else None,
                    cur.get("notes") if cur else None,
                ]
                if x
            ).lower()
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
        filtered.sort(
            key=lambda x: ((curations.get(x["assetId"]) or {}).get("rating") or 0, float(x.get("rating") or 0)),
            reverse=True,
        )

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


def query_series_paginated(state, q_params: Dict[str, str]) -> Dict:
    """Paginates series without mutating shared `_payload_cache["series"]` episodes (BUG-07 fix)."""
    q = (q_params.get("q") or "").strip().lower()
    page = parse_int_param(q_params, "page", 1, min_val=1)
    page_size = parse_int_param(q_params, "pageSize", 48, min_val=1, max_val=200)

    real_series, real_total = state.catalog_db.get_payloads_readonly("series")
    is_sample = real_total == 0
    source_series = real_series if real_series else get_sample_library()["anime"]
    playback = state.catalog_db.get_all_playback_states()
    curations = state.catalog_db.get_all_curations()

    filtered = []
    for raw_s in source_series:
        if q:
            hay = " ".join(
                str(x)
                for x in [
                    raw_s.get("title"),
                    raw_s.get("originalTitle"),
                    raw_s.get("creator"),
                    raw_s.get("genre"),
                    raw_s.get("plot"),
                ]
                if x
            ).lower()
            if q not in hay:
                continue
        filtered.append(raw_s)

    total = len(filtered)
    start = (page - 1) * page_size
    items = []
    for raw_s in filtered[start : start + page_size]:
        s = dict(raw_s)
        cur = curations.get(s.get("id") or s.get("assetId"), {})
        s["favorite"] = bool(cur.get("favorite"))
        s["userRating"] = int(cur.get("rating") or 0)
        raw_eps = raw_s.get("episodes") or []
        if not s.get("poster") and raw_eps and raw_eps[0].get("resourceId"):
            s["poster"] = thumb_url(raw_eps[0]["resourceId"], 480)
        # Copy each episode dict so cached objects are never mutated across concurrent requests
        s["episodes"] = [
            (
                {**ep, "resumeTimeSeconds": playback[ep["resourceId"]]}
                if ep.get("resourceId") in playback
                else dict(ep)
            )
            for ep in raw_eps
        ]
        items.append(s)

    return {
        "items": items,
        "total": total,
        "libraryTotal": real_total,
        "isSample": is_sample,
        "page": page,
        "pageSize": page_size,
        "totalPages": max(1, (total + page_size - 1) // page_size),
    }


def query_albums_paginated(state, q_params: Dict[str, str]) -> Dict:
    q = (q_params.get("q") or "").strip().lower()
    genre = (q_params.get("genre") or "").strip().lower()
    fmt = (q_params.get("format") or "").strip().lower()
    favorite_only = q_params.get("favorite") == "true"
    page = parse_int_param(q_params, "page", 1, min_val=1)
    page_size = parse_int_param(q_params, "pageSize", 48, min_val=1, max_val=200)

    real_albums, real_total = state.catalog_db.get_payloads_readonly("album")
    is_sample = real_total == 0
    source_albums = real_albums if real_albums else get_sample_library()["music"]
    curations = state.catalog_db.get_all_curations()

    filtered = []
    for raw_a in source_albums:
        cur = curations.get(raw_a.get("id") or raw_a.get("assetId"), {})
        is_fav = bool(cur.get("favorite"))
        if favorite_only and not is_fav:
            continue
        if genre and genre not in (raw_a.get("genre") or "").lower():
            continue
        if fmt and not (raw_a.get("format") or "").lower().startswith(fmt):
            continue
        if q:
            track_titles = " ".join(t.get("title") or "" for t in raw_a.get("tracks") or [])
            hay = " ".join(
                str(x)
                for x in [
                    raw_a.get("title"),
                    raw_a.get("artist"),
                    raw_a.get("genre"),
                    raw_a.get("format"),
                    track_titles,
                ]
                if x
            ).lower()
            if q not in hay:
                continue
        filtered.append((raw_a, cur))

    total = len(filtered)
    start = (page - 1) * page_size
    items = []
    for raw_a, cur in filtered[start : start + page_size]:
        a = dict(raw_a)
        a["favorite"] = bool(cur.get("favorite"))
        a["userRating"] = int(cur.get("rating") or 0)
        items.append(a)

    return {
        "items": items,
        "total": total,
        "libraryTotal": real_total,
        "isSample": is_sample,
        "page": page,
        "pageSize": page_size,
        "totalPages": max(1, (total + page_size - 1) // page_size),
    }


def get_music_slice(state) -> List[Dict]:
    all_albums_ro, _ = state.catalog_db.get_payloads_readonly("album")
    return [dict(a) for a in all_albums_ro[:120]] or get_sample_library()["music"]


def get_anime_slice(state) -> List[Dict]:
    all_series_ro, _ = state.catalog_db.get_payloads_readonly("series")
    return [dict(s) for s in all_series_ro[:120]] or get_sample_library()["anime"]


def get_quotes_slice(state) -> List[Dict]:
    all_films_ro, _ = state.catalog_db.get_payloads_readonly("film")
    quotes = [q for f in all_films_ro for q in (f.get("quotes") or [])][:300]
    return quotes or get_sample_library()["quotes"]


def build_library(state) -> Dict:
    sample = get_sample_library()
    all_films_ro, film_total = state.catalog_db.get_payloads_readonly("film")
    all_series_ro, series_total = state.catalog_db.get_payloads_readonly("series")
    all_albums_ro, album_total = state.catalog_db.get_payloads_readonly("album")
    all_photos_ro, photo_total = state.catalog_db.get_payloads_readonly("photo")
    observations = state.catalog_db.get_bird_observations()
    curations = state.catalog_db.get_all_curations()
    playback = state.catalog_db.get_all_playback_states()

    sample_categories = []
    lib: Dict = {}

    films_page = [enrich_film(dict(f), curations, playback) for f in all_films_ro[:120]]
    lib["films"] = films_page or sample["films"]
    lib["anime"] = [dict(s) for s in all_series_ro[:120]] or sample["anime"]
    lib["music"] = [dict(a) for a in all_albums_ro[:120]] or sample["music"]

    photo_sample_slice = all_photos_ro[:120] if all_photos_ro else state.fixture_photos[:120]
    lib["photos"] = [enrich_photo(dict(p), observations, curations) for p in photo_sample_slice]

    # Full-library quotes & creators across ALL films and series (not capped at 120)
    quotes = [q for f in all_films_ro for q in (f.get("quotes") or [])][:300]
    lib["quotes"] = quotes or sample["quotes"]
    creators = build_creators(all_films_ro, all_series_ro)
    lib["creators"] = creators or sample["creators"]

    # Build fast travel pins from cached geo-tagged photos + bird observations (BUG-01 fix!)
    geo_base, geo_is_sample = get_geo_photos_base(state)
    if not geo_is_sample and geo_base:
        pins = build_travel_pins(geo_base, birds_only=False, observations=observations)
        bird_geo = [g for g in geo_base if g["assetId"] in observations]
        bird_pins = (
            build_travel_pins(bird_geo, birds_only=True, observations=observations)
            if bird_geo
            else []
        )
    else:
        pins = []
        bird_pins = []
    lib["travelPins"] = pins or sample["travelPins"]
    lib["birdTravelPins"] = bird_pins
    lib["transcodePresets"] = state.transcoder.get_presets()
    real_nodes = state.network_mgr.list_nodes()
    lib["networkServers"] = real_nodes if real_nodes else sample["networkServers"]

    for key, real in (
        ("films", film_total),
        ("anime", series_total),
        ("music", album_total),
        ("photos", photo_total),
        ("quotes", quotes),
        ("creators", creators),
        ("travelPins", pins),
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


def _lookup_payload_and_kind(db, asset_id: str) -> Optional[Tuple[str, Dict]]:
    """Reads (kind, payload) directly from SQLite instead of guessing from assetId prefixes (BUG-13)."""
    fn = getattr(db, "get_payload_with_kind", None)
    if callable(fn):
        return fn(asset_id)
    # Graceful fallback if older CatalogDatabase is injected
    payload = db.get_payload(asset_id)
    if not payload:
        return None
    with db.lock:
        row = db.conn.execute("SELECT kind FROM asset_payload WHERE asset_id = ?;", (asset_id,)).fetchone()
        if row and row["kind"]:
            return str(row["kind"]), payload
        arow = db.conn.execute("SELECT kind FROM asset_record WHERE id = ?;", (asset_id,)).fetchone()
        if arow and arow["kind"]:
            return str(arow["kind"]), payload
    if "photo" in asset_id:
        return "photo", payload
    if asset_id.startswith("film_"):
        return "film", payload
    if asset_id.startswith("series_"):
        return "series", payload
    return "album", payload


def search_everything(state, q: str, kind_filter: str = "", limit: int = 50) -> List[Dict]:
    ql = (q or "").strip().lower()
    kinds = [kind_filter] if kind_filter and kind_filter not in ("all", "bird") else None
    results = []
    if ql and kind_filter != "bird":
        fts_hits = state.catalog_db.search_fts(q, limit=limit, kinds=kinds)
        payload_cache: Dict[str, Dict] = {}
        for hit in fts_hits:
            if hit.get("kind") == "quote" and hit.get("assetId"):
                aid = hit["assetId"]
                if aid not in payload_cache:
                    payload_cache[aid] = state.catalog_db.get_payload(aid) or {}
                pl = payload_cache[aid]
                if pl.get("resourceId"):
                    hit["resourceId"] = pl["resourceId"]
                hit["playable"] = bool(pl.get("playable"))
                if not hit.get("poster") and pl.get("poster"):
                    hit["poster"] = pl["poster"]
            results.append(hit)

    if ql and (not kind_filter or kind_filter in ("all", "bird")):
        for o in state.catalog_db.list_bird_observations(limit=500, search=q):
            results.append(
                {
                    "assetId": o["assetId"],
                    "kind": "bird",
                    "title": f"{o['commonNameZH'] or ''} {o['scientificName']}".strip(),
                    "snippet": f"{o['commonNameEN'] or ''} • {o.get('familyZH') or o.get('family') or ''} • {o['state']} • {o['confidence'] * 100:.1f}%"
                    + (" • confirmed" if o["confirmed"] else ""),
                    "thumbUrl": thumb_url(o["resourceId"], 160) if o["resourceId"] else None,
                }
            )

    # Match user curation tags & notes using true DB `kind` (BUG-13 fix)
    if ql and (not kind_filter or kind_filter == "all"):
        for aid, cur in state.catalog_db.get_all_curations().items():
            tag_str = " ".join(cur.get("tags") or [])
            note_str = cur.get("notes") or ""
            if ql in tag_str.lower() or ql in note_str.lower():
                found = _lookup_payload_and_kind(state.catalog_db, aid)
                if found:
                    k, payload = found
                    results.append(
                        {
                            "assetId": aid,
                            "kind": k,
                            "title": payload.get("title") or aid,
                            "snippet": f"Tags: {tag_str} {note_str}".strip()[:180],
                            "thumbUrl": payload.get("thumbUrl") or payload.get("poster") or payload.get("cover"),
                        }
                    )

    seen, deduped = set(), []
    for r in results:
        key = (r["assetId"], r["kind"], r["title"], r.get("timestamp"))
        if key in seen:
            continue
        seen.add(key)
        deduped.append(r)
    return deduped[:limit]
