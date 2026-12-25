#!/usr/bin/env python3
"""
Windows/backend/api/bird_service.py

BioCLIP 2 bird recognition endpoints, multi-frame shutter burst consensus,
user confirmation & few-shot personal prototype sync, high-throughput GPU batch
scanning, and CSV / eBird / BirdReport exports for LocalShelf Windows (v1.4.0).
"""

import base64
import binascii
import csv
import hashlib
import io
import logging
import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Dict, List, Optional, Tuple

from PIL import Image

from api.http_utils import (
    BadRequestError,
    NotFoundError,
    ServiceUnavailableError,
    UnprocessableError,
    parse_body_float,
    safe_localtime,
    safe_strftime,
    safe_year_bounds,
)
from core.geocoder import reverse_geocode
from core.library_scanner import open_image_any, resource_id, stable_id, thumb_url
from core.photo_pairing import IMAGE_EXTENSIONS, RAW_EXTENSIONS
from models.bioclip2_onnx import TAXONOMY_BY_SCI, build_geo_temporal_advisory, get_taxon_info

logger = logging.getLogger("localshelf.bird")


def _clear_embedding_confirmed(db, asset_id: str) -> None:
    """Clears confirmed flag on bird_embedding when an observation is dismissed/deleted (BUG-08)."""
    fn = getattr(db, "clear_bird_embedding_confirmed", None)
    if callable(fn):
        fn(asset_id)
        return
    with db.lock, db.conn:
        db.conn.execute(
            "UPDATE bird_embedding SET confirmed = 0, updated_date = ? WHERE asset_id = ?;",
            (time.time(), asset_id),
        )


def _has_bird_embedding(db, asset_id: str) -> bool:
    fn = getattr(db, "has_bird_embedding", None)
    if callable(fn):
        return bool(fn(asset_id))
    with db.lock:
        row = db.conn.execute(
            "SELECT 1 FROM bird_embedding WHERE asset_id = ?;",
            (asset_id,),
        ).fetchone()
    return row is not None


def resolve_bird_source(state, body: Dict) -> Tuple[Optional[str], Optional[str], Optional[str]]:
    """Returns (asset_id, resource_id, file_path) for the image to analyze (SEC-06 hardened)."""
    db = state.catalog_db
    if body.get("resourceId"):
        res = db.get_resource(body["resourceId"])
        if res:
            return res["asset_id"], res["id"], res["file_path"]
    if body.get("assetId"):
        resources = db.get_resources_for_asset(body["assetId"])
        order = {"primaryOriginal": 0, "birdSource": 1, "alternateEdition": 2, "rawComponent": 3}
        resources = [r for r in resources if r["role"] in order]
        if resources:
            r = sorted(resources, key=lambda x: order[x["role"]])[0]
            return r["asset_id"], r["id"], r["file_path"]
    if body.get("imageBase64"):
        raw_b64 = body["imageBase64"]
        if not isinstance(raw_b64, str):
            raise BadRequestError("imageBase64 must be a string")
        if "," in raw_b64:
            raw_b64 = raw_b64.split(",", 1)[1]
        raw_b64 = re.sub(r"\s+", "", raw_b64)
        try:
            data = base64.b64decode(raw_b64, validate=True)
        except (binascii.Error, ValueError):
            raise BadRequestError("Invalid base64 image data")
        if not data:
            raise BadRequestError("Empty base64 image data")
        # SEC-06: Verify decoded bytes are a genuine image BEFORE writing to disk or inserting DB rows!
        try:
            with Image.open(io.BytesIO(data)) as check_im:
                check_im.verify()
        except Exception:
            raise BadRequestError("Uploaded imageBase64 is not a valid image")

        digest = hashlib.sha1(data).hexdigest()[:16]
        fname = os.path.basename(body.get("filename") or f"upload_{digest}.jpg")
        ext = os.path.splitext(fname)[1].lower()
        if ext not in IMAGE_EXTENSIONS:
            ext = ".jpg"
        os.makedirs(state.upload_dir, exist_ok=True)
        safe_name = f"{digest}_{re.sub(r'[^A-Za-z0-9._-]+', '_', os.path.splitext(fname)[0])[:40]}{ext}"
        img_path = os.path.join(state.upload_dir, safe_name)
        if not os.path.exists(img_path):
            tmp_path = f"{img_path}.{threading.get_ident()}.tmp"
            try:
                with open(tmp_path, "wb") as f:
                    f.write(data)
                os.replace(tmp_path, img_path)
            except Exception:
                try:
                    if os.path.exists(tmp_path):
                        os.remove(tmp_path)
                except OSError:
                    pass
                raise
        res_id = resource_id(img_path)
        asset_id = stable_id("uploaded_photo", img_path)
        db.insert_asset(asset_id, "photo", fname, time.time(), None)
        db.insert_resource(res_id, asset_id, img_path, "birdSource", len(data))
        return asset_id, res_id, img_path
    img_path = body.get("imagePath")
    if img_path:
        img_path = os.path.abspath(str(img_path))
        if os.path.splitext(img_path)[1].lower() not in IMAGE_EXTENSIONS | RAW_EXTENSIONS:
            raise BadRequestError("Unsupported image type")
        if not os.path.isfile(img_path):
            raise BadRequestError(f"Image not found: {img_path}")
        res_id = resource_id(img_path)
        existing = db.get_resource(res_id)
        if existing:
            return existing["asset_id"], res_id, img_path
        asset_id = stable_id("picked_photo", img_path)
        db.insert_asset(asset_id, "photo", os.path.basename(img_path), os.path.getmtime(img_path), None)
        db.insert_resource(res_id, asset_id, img_path, "birdSource", os.path.getsize(img_path))
        return asset_id, res_id, img_path
    return None, None, None


def analyze_bird_image(
    state,
    asset_id: Optional[str],
    res_id: str,
    img_path: str,
    bypass_gate: bool = False,
    mode: str = "smart",
    crop: Optional[Dict] = None,
    presence_gate_cosine: Optional[float] = None,
    use_personal_prototypes: bool = True,
    max_size: Optional[int] = None,
) -> Optional[Dict]:
    """Classifies one image, stores its 768-dim visual embedding, and saves the observation."""
    img = open_image_any(img_path, max_size=max_size)
    if img is None:
        return None
    started = time.time()
    with state.classifier_lock:
        res = state.classifier.classify(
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

    if asset_id and res["emittedState"] != "NO_BIRD_DETECTED":
        pl = state.catalog_db.get_payload(asset_id) or {}
        p_lat = pl.get("lat")
        p_lng = pl.get("lng")
        dt = safe_localtime(pl.get("takenAt"))
        p_month = dt.month if dt is not None else None
        place_zh = (
            reverse_geocode(float(p_lat), float(p_lng))["placeZH"]
            if (p_lat is not None and p_lng is not None)
            else None
        )
        adv = build_geo_temporal_advisory(
            res.get("emittedScientificName") or res.get("rawTop1Species"),
            lat=p_lat,
            month=p_month,
            place_zh=place_zh,
        )
        if adv:
            res["geoTemporalAdvisory"] = adv

    now = time.time()
    if asset_id and emb_vec is not None and crop is None:
        sci_for_emb = res["emittedScientificName"] if res["emittedState"] == "SPECIES_CANDIDATE" else None
        state.catalog_db.upsert_bird_embedding(asset_id, emb_vec, scientific_name=sci_for_emb)
    if res["emittedState"] != "NO_BIRD_DETECTED":
        state.catalog_db.insert_bird_observation(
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
        state.catalog_db.log_bird_analysis(asset_id, res["emittedState"], now)
    return res


def handle_analyze_bird(state, body: Dict) -> Dict:
    if not state.classifier:
        raise ServiceUnavailableError(f"BioCLIP 2 classifier not ready: {state.classifier_error}")
    asset_id, res_id, img_path = resolve_bird_source(state, body)
    if not img_path or not res_id:
        raise BadRequestError("assetId, resourceId, imagePath, or imageBase64 is required")
    mode = body.get("mode") or "smart"
    crop = body.get("crop")
    gate_override = body.get("presenceGateCosine")
    if gate_override is not None:
        gate_override = max(0.50, min(0.90, parse_body_float(gate_override, "presenceGateCosine")))
    use_personal = bool(body.get("usePersonalPrototypes", True))
    res = analyze_bird_image(
        state,
        asset_id,
        res_id,
        img_path,
        bypass_gate=bool(body.get("bypassGate", False)),
        mode=mode,
        crop=crop,
        presence_gate_cosine=gate_override,
        use_personal_prototypes=use_personal,
    )
    if res is None:
        raise UnprocessableError("Could not decode image (no embedded preview in RAW?)")
    return res


def handle_analyze_bird_burst(state, body: Dict) -> Dict:
    if not state.classifier:
        raise ServiceUnavailableError(f"BioCLIP 2 classifier not ready: {state.classifier_error}")
    burst_id = (body.get("burstGroupId") or "").strip()
    asset_ids = list(body.get("assetIds") or [])
    if burst_id and not asset_ids:
        # PERF-03: use zero-copy readonly payloads instead of copying 71k+ dicts
        all_photos, _ = state.catalog_db.get_payloads_readonly("photo")
        matched = [p for p in all_photos if p.get("burstGroupId") == burst_id]
        matched.sort(key=lambda x: (x.get("takenAt") or 0, x.get("filename") or ""))
        asset_ids = [p["assetId"] for p in matched[:8]]
    if not asset_ids:
        raise BadRequestError("burstGroupId or assetIds is required")

    frames_meta = []
    imgs = []
    for aid in asset_ids[:8]:
        a_id, r_id, path = resolve_bird_source(state, {"assetId": aid})
        if not path or not r_id:
            continue
        img = open_image_any(path, max_size=1080)
        if img is None:
            continue
        pl = state.catalog_db.get_payload(a_id) or {}
        frames_meta.append(
            {
                "assetId": a_id,
                "resourceId": r_id,
                "filename": pl.get("filename") or os.path.basename(path),
                "thumbUrl": thumb_url(r_id, 320),
                "imageUrl": thumb_url(r_id, 1080),
            }
        )
        imgs.append(img.convert("RGB"))
    if not imgs:
        raise UnprocessableError("No decodable images found in burst")

    started = time.time()
    use_personal = bool(body.get("usePersonalPrototypes", True))
    with state.classifier_lock:
        res = state.classifier.classify_burst(imgs, use_personal_prototypes=use_personal)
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
            state.catalog_db.upsert_bird_embedding(km["assetId"], emb_vec, scientific_name=sci_e)
    return res


def handle_confirm_bird(state, body: Dict) -> Dict:
    db = state.catalog_db
    asset_id = body.get("assetId")
    if not asset_id:
        raise BadRequestError("assetId is required")
    if not db.asset_exists(asset_id):
        raise NotFoundError("Unknown asset")

    # Dismiss false positives ("Not a bird") and clean personal prototypes (BUG-08 fix)
    if body.get("notABird"):
        db.delete_bird_observation(asset_id=asset_id)
        _clear_embedding_confirmed(db, asset_id)
        db.log_bird_analysis(asset_id, "NO_BIRD_DETECTED", time.time())
        state.refresh_personal_prototypes()
        return {"status": "DISMISSED"}

    sci = (body.get("scientificName") or "").strip()
    if not sci:
        raise BadRequestError("scientificName is required")
    tax = get_taxon_info(sci)
    zh = body.get("commonNameZH") or tax.get("commonNameZH")
    en = body.get("commonNameEN") or tax.get("commonNameEN")
    fam = body.get("family") or tax.get("family")
    fam_zh = body.get("familyZH") or tax.get("familyZH")
    order = body.get("order") or tax.get("order")
    notes = (body.get("notes") or "").strip()
    crop = body.get("crop")
    confidence = parse_body_float(body.get("confidence"), "confidence", default=1.0)
    logit = parse_body_float(body.get("logit"), "logit", default=0.0)
    now = time.time()

    target_assets = [asset_id]
    if body.get("applyToBurst"):
        p = db.get_payload(asset_id)
        burst_id = p.get("burstGroupId") if p else None
        if burst_id:
            # PERF-03: zero-copy scan of cached photo payloads
            all_photos, _ = db.get_payloads_readonly("photo")
            for ph in all_photos:
                if ph.get("burstGroupId") == burst_id and ph["assetId"] not in target_assets:
                    target_assets.append(ph["assetId"])

    for aid in target_assets:
        db.insert_bird_observation(
            f"{aid}:confirmed",
            aid,
            sci,
            zh,
            en,
            fam,
            "USER_CONFIRMED",
            confidence,
            logit,
            now,
            extra={
                "notes": notes,
                "crop": crop if aid == asset_id else None,
                "inferenceMode": "user_confirmed",
                "order": order,
                "familyZH": fam_zh,
                "confidenceTier": "CONFIRMED",
            },
        )
        db.log_bird_analysis(aid, "USER_CONFIRMED", now)
        db.mark_bird_embedding_confirmed(aid, sci)

    # BUG-08 fix: generate an embedding for THIS confirmed asset whenever it lacks its own
    # bird_embedding row (even if other photos of the same species were already confirmed!).
    if state.classifier:
        try:
            if not _has_bird_embedding(db, asset_id):
                _, _, img_path = resolve_bird_source(state, {"assetId": asset_id})
                if img_path:
                    img = open_image_any(img_path, max_size=720)
                    if img is not None:
                        with state.classifier_lock:
                            r_emb = state.classifier.classify(
                                img.convert("RGB"),
                                mode="fast",
                                crop=crop,
                                return_embedding=True,
                            )
                        vec = r_emb.get("_embedding")
                        if vec is not None:
                            db.upsert_bird_embedding(asset_id, vec, scientific_name=sci, confirmed=True)
        except Exception as exc:
            logger.warning("Failed to backfill confirmed embedding for %s: %s", asset_id, exc)

    proto_count = state.refresh_personal_prototypes()
    return {
        "status": "CONFIRMED",
        "confirmedCount": len(target_assets),
        "personalPrototypeSpecies": proto_count,
    }


def handle_delete_bird_observation(
    state,
    obs_id: Optional[str] = None,
    asset_id: Optional[str] = None,
) -> Dict:
    """Deletes bird observation(s), clears confirmed prototype flags, and refreshes prototypes (BUG-08)."""
    db = state.catalog_db
    affected_assets = set()
    if asset_id:
        affected_assets.add(asset_id)
    elif obs_id:
        with db.lock:
            row = db.conn.execute("SELECT asset_id FROM bird_observation WHERE id = ?;", (obs_id,)).fetchone()
            if row and row["asset_id"]:
                affected_assets.add(row["asset_id"])

    db.delete_bird_observation(obs_id=obs_id, asset_id=asset_id)
    for aid in affected_assets:
        # Only clear confirmed flag if no remaining :confirmed observation exists for this asset
        with db.lock:
            rem = db.conn.execute(
                "SELECT 1 FROM bird_observation WHERE asset_id = ? AND id LIKE '%:confirmed';",
                (aid,),
            ).fetchone()
        if rem is None:
            _clear_embedding_confirmed(db, aid)

    state.refresh_personal_prototypes()
    return {"status": "DELETED"}


class BirdBatch:
    """Runs presence-gated bird classification over library photos with GPU batching & prefetch."""

    def __init__(self, state):
        self.state = state
        self.lock = threading.Lock()
        self.cancel = threading.Event()
        self.state_dict: Dict = {
            "state": "idle",
            "total": 0,
            "done": 0,
            "birds": 0,
            "noBird": 0,
            "errors": 0,
            "current": None,
            "mode": "fast",
            "scope": "all",
            "startedAt": None,
            "finishedAt": None,
            "photosPerSec": 0.0,
            "etaSeconds": None,
            "recentFinds": [],
        }

    def is_running(self) -> bool:
        with self.lock:
            return self.state_dict["state"] in ("starting", "running")

    def status(self) -> Dict:
        with self.lock:
            st = dict(self.state_dict)
            st["recentFinds"] = list(self.state_dict["recentFinds"])
            return st

    def select_candidates(
        self,
        reanalyze: bool = False,
        root_id: Optional[str] = None,
        folder: Optional[str] = None,
        camera: Optional[str] = None,
        lens: Optional[str] = None,
        year: Optional[str] = None,
        min_focal: float = 0.0,
    ) -> Tuple[List[Dict], int]:
        photos_ro, _ = self.state.catalog_db.get_payloads_readonly("photo")
        photos = photos_ro if photos_ro else self.state.fixture_photos
        total_all = len(photos)
        done = set() if reanalyze else self.state.catalog_db.analyzed_bird_assets()
        ts_lo, ts_hi = None, None
        if year and str(year).isdigit():
            bounds = safe_year_bounds(int(year))
            if bounds is not None:
                ts_lo, ts_hi = bounds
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
                if ta is None or ta < ts_lo or ta >= ts_hi:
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

    def preview(self, **kwargs) -> Dict:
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

    def start(
        self,
        reanalyze: bool = False,
        mode: str = "fast",
        root_id: Optional[str] = None,
        folder: Optional[str] = None,
        camera: Optional[str] = None,
        lens: Optional[str] = None,
        year: Optional[str] = None,
        min_focal: float = 0.0,
    ) -> bool:
        with self.lock:
            if self.state_dict["state"] in ("starting", "running"):
                return False
            self.state_dict["state"] = "starting"

        try:
            todo, _ = self.select_candidates(
                reanalyze=reanalyze,
                root_id=root_id,
                folder=folder,
                camera=camera,
                lens=lens,
                year=year,
                min_focal=min_focal,
            )
        except Exception:
            with self.lock:
                self.state_dict["state"] = "idle"
            raise

        mode = "smart" if mode == "smart" else "fast"
        scope_parts = [
            x
            for x in [
                f"≥{int(min_focal)}mm" if min_focal and float(min_focal) > 0 else None,
                camera,
                lens,
                year,
                folder,
                root_id,
            ]
            if x
        ]
        scope = " · ".join(scope_parts) or "all"
        with self.lock:
            self.cancel.clear()
            self.state_dict = {
                "state": "running",
                "total": len(todo),
                "done": 0,
                "birds": 0,
                "noBird": 0,
                "errors": 0,
                "current": None,
                "mode": mode,
                "scope": scope,
                "startedAt": time.time(),
                "finishedAt": None,
                "photosPerSec": 0.0,
                "etaSeconds": None,
                "recentFinds": [],
            }
        threading.Thread(target=self._run, args=(todo, mode), daemon=True, name="bird-batch").start()
        return True

    def _record_progress(
        self,
        done_inc: int = 0,
        birds_inc: int = 0,
        nobird_inc: int = 0,
        err_inc: int = 0,
        current: Optional[str] = None,
        find: Optional[Dict] = None,
    ) -> None:
        with self.lock:
            self.state_dict["done"] += done_inc
            self.state_dict["birds"] += birds_inc
            self.state_dict["noBird"] += nobird_inc
            self.state_dict["errors"] += err_inc
            if current is not None:
                self.state_dict["current"] = current
            if find is not None:
                self.state_dict["recentFinds"] = [find] + self.state_dict["recentFinds"][:11]
            elapsed = max(0.1, time.time() - (self.state_dict["startedAt"] or time.time()))
            if self.state_dict["done"] > 0:
                rate = self.state_dict["done"] / elapsed
                self.state_dict["photosPerSec"] = round(rate, 2)
                rem = max(0, self.state_dict["total"] - self.state_dict["done"])
                self.state_dict["etaSeconds"] = int(round(rem / rate)) if rate > 0.01 else None

    def _resolve_photo_resource(self, p: Dict) -> Optional[Dict]:
        db = self.state.catalog_db
        res_id = p.get("resourceId")
        res = db.get_resource(res_id) if res_id else None
        if not res:
            resources = db.get_resources_for_asset(p["assetId"])
            res = next((r for r in resources if r["role"] in ("primaryOriginal", "birdSource", "rawComponent")), None)
        return res

    def _save_batch_result(self, p: Dict, res: Dict, out: Dict) -> None:
        db = self.state.catalog_db
        now = time.time()
        if out["emittedState"] == "NO_BIRD_DETECTED":
            db.log_bird_analysis(p["assetId"], out["emittedState"], now)
            self._record_progress(done_inc=1, nobird_inc=1)
        else:
            db.insert_bird_observation(
                f"{p['assetId']}:auto",
                p["assetId"],
                out["emittedScientificName"],
                out["emittedCommonNameZH"],
                out["emittedCommonNameEN"],
                out.get("family") or out.get("genus"),
                out["emittedState"],
                out["emittedConfidence"],
                out["rawTop1Logit"],
                now,
                extra={
                    "crop": out.get("detectedCrop"),
                    "inferenceMode": out.get("inferenceMode"),
                    "peakCosine": out.get("peakCosine"),
                    "confidenceTier": out.get("confidenceTier"),
                    "order": out.get("order"),
                    "familyZH": out.get("familyZH"),
                },
            )
            db.log_bird_analysis(p["assetId"], out["emittedState"], now)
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

    def _run(self, todo: List[Dict], mode: str) -> None:
        if mode == "fast":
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
                        with self.state.classifier_lock:
                            outs = self.state.classifier.classify_batch_fast(
                                [v[2] for v in valid], return_embedding=True
                            )
                        for (p, res, _), out in zip(valid, outs):
                            emb_vec = out.pop("_embedding", None)
                            if emb_vec is not None:
                                sci_e = (
                                    out["emittedScientificName"]
                                    if out["emittedState"] == "SPECIES_CANDIDATE"
                                    else None
                                )
                                self.state.catalog_db.upsert_bird_embedding(
                                    p["assetId"], emb_vec, scientific_name=sci_e
                                )
                            self._save_batch_result(p, res, out)
                    except Exception as exc:
                        logger.warning("Bird batch chunk error: %s", exc)
                        self._record_progress(done_inc=len(valid), err_inc=len(valid))
        else:
            for p in todo:
                if self.cancel.is_set():
                    break
                self._record_progress(current=p.get("filename") or p.get("title"))
                try:
                    res = self._resolve_photo_resource(p)
                    # PERF-03: cap decode at 1600px in smart batch mode (ample for 224px tiles)
                    out = (
                        analyze_bird_image(
                            self.state,
                            p["assetId"],
                            res["id"],
                            res["file_path"],
                            mode="smart",
                            max_size=1600,
                        )
                        if res
                        else None
                    )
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
                except Exception as exc:
                    logger.warning("Bird batch smart error on %s: %s", p.get("filename"), exc)
                    self._record_progress(done_inc=1, err_inc=1)

        with self.lock:
            self.state_dict["state"] = "cancelled" if self.cancel.is_set() else "finished"
            self.state_dict["current"] = None
            self.state_dict["etaSeconds"] = 0
            self.state_dict["finishedAt"] = time.time()


# ----------------------------------------------------------------------
# Export Helpers (O(1) photo payload lookup + Windows-safe timestamps)
# ----------------------------------------------------------------------

def _build_photo_payload_index(state) -> Dict[str, Dict]:
    """Single O(1) lookup map from cached photo payloads, eliminating N+1 SQLite queries (PERF-03)."""
    photos_ro, _ = state.catalog_db.get_payloads_readonly("photo")
    by_id = {p["assetId"]: p for p in photos_ro if p.get("assetId")}
    for fx in state.fixture_photos:
        aid = fx.get("assetId")
        if aid and aid not in by_id:
            by_id[aid] = fx
    return by_id


def export_birds_csv(state) -> str:
    obs = state.catalog_db.list_bird_observations(limit=50000)
    by_id = _build_photo_payload_index(state)
    buf = io.StringIO()
    # UTF-8 BOM so Microsoft Excel on Windows displays Chinese names cleanly
    buf.write("\ufeff")
    writer = csv.writer(buf)
    writer.writerow(
        [
            "ObservationDate",
            "CommonNameZH",
            "CommonNameEN",
            "ScientificName",
            "Family",
            "FamilyZH",
            "ProtectionLevel",
            "ProtectionZH",
            "GuildZH",
            "State",
            "Confirmed",
            "Confidence",
            "PeakCosine",
            "Filename",
            "Latitude",
            "Longitude",
            "Camera",
            "Lens",
            "Notes",
        ]
    )
    for o in obs:
        aid = o["assetId"]
        payload = by_id.get(aid) or state.catalog_db.get_payload(aid) or {}
        dt_str = safe_strftime(o.get("observationDate"), "%Y-%m-%d %H:%M:%S")
        tax = TAXONOMY_BY_SCI.get(o["scientificName"], {})
        writer.writerow(
            [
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
            ]
        )
    return buf.getvalue()


def export_birds_ebird_csv(state) -> str:
    """Exports bird observations in standard 19-column eBird Record Format CSV (importable to eBird.org)."""
    obs = state.catalog_db.list_bird_observations(limit=50000)
    by_id = _build_photo_payload_index(state)
    buf = io.StringIO()
    writer = csv.writer(buf)
    for o in obs:
        sci = o.get("scientificName") or ""
        parts = sci.split(" ", 1)
        genus = parts[0] if parts else ""
        species = parts[1] if len(parts) > 1 else ""
        tax = TAXONOMY_BY_SCI.get(sci, {})
        common_en = o.get("commonNameEN") or tax.get("commonNameEN") or sci
        aid = o["assetId"]
        payload = by_id.get(aid) or state.catalog_db.get_payload(aid) or {}
        lat = payload.get("lat")
        lng = payload.get("lng")
        geo = reverse_geocode(float(lat), float(lng)) if (lat is not None and lng is not None) else None
        loc_name = geo["placeZH"] if geo else (payload.get("folder") or "LocalShelf Archive")
        state_prov = geo["regionZH"] if geo else ""
        country_code = (geo["countryCode"] if geo else "") or "CN"
        ts = payload.get("takenAt") or o.get("observationDate")
        date_str = safe_strftime(ts, "%m/%d/%Y")
        time_str = safe_strftime(ts, "%H:%M")
        comment = " | ".join(
            x
            for x in [
                o.get("notes"),
                f"ZH: {o.get('commonNameZH') or tax.get('commonNameZH') or ''}",
                f"BioCLIP2 {((o.get('confidence') or 0) * 100):.0f}%" + (" (Confirmed)" if o.get("confirmed") else ""),
                payload.get("filename"),
            ]
            if x
        )
        writer.writerow(
            [
                common_en,
                genus,
                species,
                "1",
                comment,
                loc_name,
                f"{float(lat):.6f}" if lat is not None else "",
                f"{float(lng):.6f}" if lng is not None else "",
                date_str,
                time_str,
                state_prov,
                country_code,
                "Incidental",
                "1",
                "",
                "N",
                "",
                "",
                "Exported by LocalShelf Windows v1.4.0",
            ]
        )
    return buf.getvalue()


def export_birds_birdreport_csv(state) -> str:
    """Exports bird observations in China Bird Watching Record Center (中国观鸟记录中心 birdreport.cn) UTF-8 BOM CSV."""
    obs = state.catalog_db.list_bird_observations(limit=50000)
    by_id = _build_photo_payload_index(state)
    buf = io.StringIO()
    buf.write("\ufeff")
    writer = csv.writer(buf)
    writer.writerow(
        [
            "记录日期",
            "开始时间",
            "地点名称",
            "国家",
            "省/直辖市",
            "城市/湿地",
            "纬度",
            "经度",
            "中文名",
            "拉丁学名",
            "英文名",
            "目",
            "科",
            "国家保护级别",
            "数量",
            "人工复核",
            "置信度",
            "拍摄文件",
            "备注",
        ]
    )
    for o in obs:
        sci = o.get("scientificName") or ""
        tax = TAXONOMY_BY_SCI.get(sci, {})
        aid = o["assetId"]
        payload = by_id.get(aid) or state.catalog_db.get_payload(aid) or {}
        lat = payload.get("lat")
        lng = payload.get("lng")
        geo = reverse_geocode(float(lat), float(lng)) if (lat is not None and lng is not None) else None
        ts = payload.get("takenAt") or o.get("observationDate")
        date_str = safe_strftime(ts, "%Y-%m-%d")
        time_str = safe_strftime(ts, "%H:%M")
        writer.writerow(
            [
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
            ]
        )
    return buf.getvalue()
