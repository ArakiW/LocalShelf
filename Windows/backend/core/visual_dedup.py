#!/usr/bin/env python3
"""
Windows/backend/core/visual_dedup.py

Perceptual dHash Visual Near-Duplicate & Sharpness Keeper Finder (v1.4.0).
Strictly read-only (ADR-001): never modifies or deletes source media files.
Uses cached thumbnails / JPEG drafts + SQLite dHash caching + 4-band LSH bucketing
to group visually similar photos (re-compressed duplicates, resized copies, or near-identical
burst shots) and rank each group by Laplacian focus sharpness.
"""

import logging
import os
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from typing import Callable, Dict, List, Optional, Tuple

import numpy as np
from PIL import Image

logger = logging.getLogger(__name__)


def compute_dhash_64(img: Image.Image) -> int:
    """Computes a 64-bit horizontal gradient difference hash (9x8 grayscale)."""
    gray = img.convert("L").resize((9, 8), Image.Resampling.BILINEAR)
    arr = np.asarray(gray, dtype=np.int16)
    diff = arr[:, 1:] > arr[:, :-1]
    bits = 0
    for b in diff.flatten():
        bits = (bits << 1) | int(bool(b))
    # Convert unsigned 64-bit to signed int64 for SQLite INTEGER storage
    if bits >= (1 << 63):
        bits -= (1 << 64)
    return int(bits)


def _to_u64(val: int) -> int:
    return val & ((1 << 64) - 1)


def find_visual_similar_photos(
    db,
    photos: List[Dict],
    thumb_dir: str,
    open_image_fn: Callable,
    sharpness_fn: Callable,
    thumb_url_fn: Callable,
    max_hamming: int = 6,
    max_scan: int = 800,
    folder_filter: str = "",
    limit_groups: int = 50,
) -> Dict:
    """
    Computes (and caches in SQLite `photo_dhash`) perceptual dHashes + sharpness scores
    for up to `max_scan` photos, then clusters near-duplicates via 4-band LSH + Union-Find.
    """
    candidates = [p for p in photos if not folder_filter or p.get("folder") == folder_filter]
    total_pool = len(candidates)
    sample = candidates[:max_scan]

    cached = db.get_photo_dhashes()
    to_compute = []
    ready: List[Tuple[Dict, int, float]] = []

    for p in sample:
        aid = p.get("assetId")
        rid = p.get("resourceId")
        if not aid or not rid:
            continue
        mtime = float(p.get("takenAt") or 0.0)
        hit = cached.get(aid)
        if hit and abs(hit[0] - mtime) < 1e-3:
            ready.append((p, _to_u64(hit[1]), hit[2]))
        else:
            to_compute.append((p, aid, rid, mtime))

    def _compute_one(item):
        p, aid, rid, mtime = item
        # Prefer existing cached thumbnail to avoid touching slow NAS/HDD originals when possible!
        img = None
        for sz in (320, 480, 160):
            cand_thumb = os.path.join(thumb_dir, f"{rid}_{sz}.jpg")
            if os.path.isfile(cand_thumb):
                try:
                    with Image.open(cand_thumb) as im:
                        im.load()
                        img = im.convert("RGB")
                    break
                except Exception as exc:
                    logger.debug("Failed opening cached thumb %s: %s", cand_thumb, exc)
        if img is None:
            res = db.get_resource(rid)
            if not res or not os.path.isfile(res["file_path"]):
                return None
            img = open_image_fn(res["file_path"], max_size=384)
            if img is None:
                return None
            img = img.convert("RGB")
        dh_signed = compute_dhash_64(img)
        sharp = float(sharpness_fn(img))
        return (p, aid, rid, mtime, dh_signed, sharp)

    new_rows = []
    if to_compute:
        with ThreadPoolExecutor(max_workers=4) as pool:
            for out in pool.map(_compute_one, to_compute):
                if out is None:
                    continue
                p, aid, rid, mtime, dh_signed, sharp = out
                new_rows.append((aid, rid, mtime, dh_signed, sharp))
                ready.append((p, _to_u64(dh_signed), sharp))
        if new_rows:
            db.upsert_photo_dhashes(new_rows)

    n = len(ready)
    if n < 2:
        return {
            "scannedCount": n,
            "newlyHashed": len(new_rows),
            "totalPool": total_pool,
            "groupCount": 0,
            "groups": [],
        }

    # 4-band LSH over 64-bit hash (pigeonhole: Hamming <= 3 always hits >=1 band; for <=6 nearly 100% recall!)
    bands = [defaultdict(list) for _ in range(4)]
    for idx, (_, h, _) in enumerate(ready):
        bands[0][h & 0xFFFF].append(idx)
        bands[1][(h >> 16) & 0xFFFF].append(idx)
        bands[2][(h >> 32) & 0xFFFF].append(idx)
        bands[3][(h >> 48) & 0xFFFF].append(idx)

    parent = list(range(n))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    checked_pairs = set()
    for bmap in bands:
        for idxs in bmap.values():
            if len(idxs) < 2 or len(idxs) > 80:
                continue
            for i in range(len(idxs)):
                a = idxs[i]
                ha = ready[a][1]
                for j in range(i + 1, len(idxs)):
                    b = idxs[j]
                    pair = (a, b) if a < b else (b, a)
                    if pair in checked_pairs:
                        continue
                    checked_pairs.add(pair)
                    if (ha ^ ready[b][1]).bit_count() <= max_hamming:
                        union(a, b)

    comp: Dict[int, List[int]] = defaultdict(list)
    for i in range(n):
        comp[find(i)].append(i)

    groups = []
    for members in comp.values():
        if len(members) < 2:
            continue
        # Rank each group by Laplacian focus sharpness descending (best keeper first!)
        members.sort(key=lambda idx: (-ready[idx][2], -(ready[idx][0].get("sizeBytes") or 0)))
        items_out = []
        base_h = ready[members[0]][1]
        for rank, idx in enumerate(members):
            p, h, sharp = ready[idx]
            ham = (base_h ^ h).bit_count()
            rid = p.get("resourceId")
            items_out.append({
                "assetId": p["assetId"],
                "resourceId": rid,
                "title": p.get("title") or p.get("filename"),
                "filename": p.get("filename"),
                "folder": p.get("folder"),
                "sizeBytes": p.get("sizeBytes") or 0,
                "width": p.get("width"),
                "height": p.get("height"),
                "sharpnessScore": round(sharp, 1),
                "isSharpest": rank == 0,
                "similarityPct": round((1.0 - ham / 64.0) * 100.0, 1),
                "thumbUrl": thumb_url_fn(rid, 320) if rid else p.get("thumbUrl"),
                "takenAt": p.get("takenAt"),
                "speciesZH": p.get("speciesZH"),
            })
        groups.append({
            "groupId": f"vdup_{members[0]}_{len(members)}",
            "count": len(items_out),
            "bestSharpness": items_out[0]["sharpnessScore"],
            "folder": items_out[0]["folder"],
            "items": items_out[:12],
        })

    groups.sort(key=lambda g: (-g["count"], -g["bestSharpness"]))
    return {
        "scannedCount": n,
        "newlyHashed": len(new_rows),
        "totalPool": total_pool,
        "groupCount": len(groups),
        "groups": groups[:limit_groups],
    }
