#!/usr/bin/env python3
"""
Windows/backend/api/geo_service.py

Offline reverse-geocoded GPS footprint queries, travel/bird pin clustering,
and GPX 1.1 / KML 2.2 track export for LocalShelf Windows (v1.4.0).
"""

import re
from collections import Counter, defaultdict
from typing import Dict, List, Optional, Tuple

from api.http_utils import safe_strftime, xml_escape
from core.geocoder import reverse_geocode
from models.bioclip2_onnx import TAXONOMY_BY_SCI


def build_travel_pins(
    photos: List[Dict],
    birds_only: bool = False,
    observations: Optional[Dict[str, Dict]] = None,
) -> List[Dict]:
    """
    Clusters geotagged photos into travel/birding map pins.
    Resolves bird species from either pre-enriched photo dicts or `observations` (BUG-01 fix).
    """
    clusters: Dict[Tuple[float, float], List[Tuple[Dict, Optional[str], Optional[str]]]] = defaultdict(list)
    for p in photos:
        if p.get("lat") is None or p.get("lng") is None:
            continue
        obs = observations.get(p.get("assetId")) if observations else None
        sci = p.get("species") or (obs.get("scientificName") if obs else None)
        if birds_only and not sci:
            continue
        sp_zh = (
            p.get("speciesZH")
            or (obs.get("commonNameZH") if obs else None)
            or (TAXONOMY_BY_SCI.get(sci, {}).get("commonNameZH") if sci else None)
            or sci
        )
        clusters[(round(p["lat"] * 4) / 4, round(p["lng"] * 4) / 4)].append((p, sci, sp_zh))

    pins = []
    for key, items in clusters.items():
        lat = sum(item[0]["lat"] for item in items) / len(items)
        lng = sum(item[0]["lng"] for item in items) / len(items)
        folder = Counter(item[0].get("folder") or "" for item in items).most_common(1)[0][0]
        dates = sorted(item[0]["takenAt"] for item in items if item[0].get("takenAt") is not None)
        span = ""
        if dates:
            a = safe_strftime(dates[0], "%Y-%m-%d")
            b = safe_strftime(dates[-1], "%Y-%m-%d")
            if a and b:
                span = a if a == b else f"{a} → {b}"
            else:
                span = a or b
        species_counts = Counter(sp_zh or sci for _, sci, sp_zh in items if sci)
        pins.append(
            {
                "id": f"pin_{'bird_' if birds_only else ''}{key[0]}_{key[1]}",
                "name": folder or f"{lat:.2f}, {lng:.2f}",
                "country": f"{abs(lat):.3f}°{'N' if lat >= 0 else 'S'}, {abs(lng):.3f}°{'E' if lng >= 0 else 'W'}",
                "flag": "🐦" if birds_only else "📍",
                "lat": round(lat, 5),
                "lng": round(lng, 5),
                "photoCount": len(items),
                "birdCount": sum(1 for _, sci, _ in items if sci),
                "topSpecies": [{"name": sp, "count": cnt} for sp, cnt in species_counts.most_common(5)],
                "highlight": span,
                "photos": [
                    {
                        "assetId": p["assetId"],
                        "thumbUrl": p.get("thumbUrl"),
                        "title": p.get("title"),
                        "speciesZH": sp_zh,
                    }
                    for p, _, sp_zh in items[:16]
                ],
            }
        )
    pins.sort(key=lambda p: -p["photoCount"])
    return pins


def get_geo_photos_base(state) -> Tuple[List[Dict], bool]:
    """Caches geotagged photos + offline reverse geocoding keyed by payload version (<2ms on 71k photos!)."""
    ver = state.catalog_db.get_versions()["payload"]
    with state.cache_lock:
        if state.geo_cache["key"] == ver and state.geo_cache["data"] is not None:
            return state.geo_cache["data"]

    real_photos, _ = state.catalog_db.get_payloads_readonly("photo")
    geo_base = []
    for p in real_photos:
        lat, lng = p.get("lat"), p.get("lng")
        if lat is None or lng is None:
            continue
        try:
            lat_f, lng_f = float(lat), float(lng)
        except (TypeError, ValueError):
            continue
        if not (-90.0 <= lat_f <= 90.0 and -180.0 <= lng_f <= 180.0) or (
            abs(lat_f) < 1e-5 and abs(lng_f) < 1e-5
        ):
            continue
        geo = reverse_geocode(lat_f, lng_f)
        yr = safe_strftime(p.get("takenAt"), "%Y")
        t_url = p.get("thumbUrl")
        if t_url and "size=" in t_url:
            t_url = re.sub(r"size=\d+", "size=240", t_url)
        geo_base.append(
            {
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
            }
        )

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
        by_fn = {p.get("filename"): p for p in state.fixture_photos}
        for loc_name, lat_v, lng_v, fn, sci, zh, ts in sample_spots:
            fx = by_fn.get(fn)
            tax = TAXONOMY_BY_SCI.get(sci, {})
            geo = reverse_geocode(lat_v, lng_v)
            geo_base.append(
                {
                    "assetId": fx["assetId"] if fx else f"sample_map_{fn}",
                    "resourceId": fx.get("resourceId") if fx else None,
                    "lat": lat_v,
                    "lng": lng_v,
                    "takenAt": ts,
                    "year": safe_strftime(ts, "%Y"),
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
                }
            )

    result = (geo_base, is_sample)
    with state.cache_lock:
        state.geo_cache["key"] = ver
        state.geo_cache["data"] = result
    return result


def query_map_points(state, q_params: Dict[str, str]) -> Dict:
    """Returns exact WGS-84 GPS photo records enriched with offline Chinese city/wetland geocoding."""
    birds_only = q_params.get("birdsOnly") == "true"
    species_f = (q_params.get("species") or "").strip().lower()
    year_f = (q_params.get("year") or "").strip()
    folder_f = (q_params.get("folder") or "").strip()
    country_f = (q_params.get("countryZH") or "").strip()
    city_f = (q_params.get("cityZH") or "").strip()
    fav_only = q_params.get("favorite") == "true"
    q_text = (q_params.get("q") or "").strip().lower()

    geo_base, is_sample = get_geo_photos_base(state)
    observations = state.catalog_db.get_bird_observations()
    curations = state.catalog_db.get_all_curations()

    years_c: Counter = Counter()
    species_c: Counter = Counter()
    folders_c: Counter = Counter()
    countries_c: Counter = Counter()
    cities_c: Counter = Counter()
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
            hay = " ".join(
                str(x)
                for x in [
                    base["title"],
                    base["filename"],
                    base["folder"],
                    base["camera"],
                    base["cityZH"],
                    base["countryZH"],
                    base["regionZH"],
                    sci,
                    sp_zh,
                    tax.get("commonNameEN"),
                    tax.get("familyZH"),
                ]
                if x
            ).lower()
            if q_text not in hay:
                continue

        points.append(
            {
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
            }
        )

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
        "cities": [
            {"value": k[0], "countryZH": k[1], "flag": k[2], "count": v}
            for k, v in cities_c.most_common(80)
        ],
        "folders": [{"value": k, "count": v} for k, v in folders_c.most_common(60)],
        "species": [
            {"scientificName": k[0], "commonNameZH": k[1], "count": v}
            for k, v in species_c.most_common(100)
        ],
        "points": points,
    }


def export_map_track(state, q_params: Dict[str, str], fmt: str = "gpx") -> str:
    """Exports filtered GPS footprints & birding hotspots as standard GPX 1.1 or KML 2.2."""
    data = query_map_points(state, q_params)
    pts = data["points"]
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
            "  <Document>",
            "    <name>LocalShelf Travel &amp; Birding Footprints</name>",
        ]
        for p in wpts:
            name = f"{p['speciesZH']} ({p['cityZH']})" if p.get("speciesZH") else f"{p['cityZH']} · {p['title']}"
            desc = f"{p.get('placeZH') or ''} | {p.get('camera') or ''} | {p.get('species') or ''}"
            lines.append("    <Placemark>")
            lines.append(f"      <name>{xml_escape(name)}</name>")
            lines.append(f"      <description>{xml_escape(desc)}</description>")
            lines.append(f"      <Point><coordinates>{p['lng']},{p['lat']},0</coordinates></Point>")
            lines.append("    </Placemark>")
        if len(wpts) >= 2:
            coords = " ".join(f"{p['lng']},{p['lat']},0" for p in wpts)
            lines.append(
                "    <Placemark><name>Travel Route</name><LineString><coordinates>"
                + coords
                + "</coordinates></LineString></Placemark>"
            )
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
        iso_t = safe_strftime(p.get("takenAt"), "%Y-%m-%dT%H:%M:%SZ", utc=True)
        lines.append(f'  <wpt lat="{p["lat"]}" lon="{p["lng"]}">')
        lines.append(f"    <name>{xml_escape(name)}</name>")
        if p.get("species"):
            lines.append(f"    <desc>{xml_escape(p['species'])} ({xml_escape(p.get('placeZH') or '')})</desc>")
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
