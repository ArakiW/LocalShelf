#!/usr/bin/env python3
"""
Windows/backend/core/photo_pairing.py

Photo Pairing & Curation Engine for LocalShelf Windows.
Implements:
1. Sony A7R V / Nikon / Canon / Fuji RAW (.ARW/.DNG/.CR3/.NEF/.ORF/.RW2) + JPEG/HEIC + Live Photo (.MOV)
   pairing under one AssetRecord.
2. Native HEIC/HEIF opening via pillow-heif when installed.
3. EXIF metadata extraction for JPEG, HEIC, TIFF, and RAW files (including embedded JPEG EXIF fallback).
4. Rapid shutter burst grouping (shots <= 2.5s apart).
"""

import io
import logging
import os
import re
from typing import List, Dict, Optional, Tuple
from datetime import datetime
from PIL import Image
from PIL.ExifTags import TAGS

logger = logging.getLogger(__name__)

try:
    import pillow_heif
    pillow_heif.register_heif_opener()
except Exception as exc:
    logger.debug("pillow_heif unavailable: %s", exc)

RAW_EXTENSIONS = {".arw", ".dng", ".cr3", ".nef", ".raw", ".orf", ".rw2", ".raf", ".pef"}
IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".heic", ".heif", ".png", ".webp", ".tif", ".tiff"}
LIVE_PHOTO_VIDEO = {".mov", ".mp4"}


class PhotoPairingEngine:
    @staticmethod
    def extract_stem(filename: str) -> str:
        stem, _ = os.path.splitext(filename)
        # Normalize Sony burst / preview / DxO derivative naming e.g. DSC01234-DxO_DeepPRIME_thumb -> DSC01234
        stem = re.sub(r'[-_](thumb|preview|edit|dxo|crop).*$', '', stem, flags=re.IGNORECASE)
        return stem

    def pair_directory_files(self, file_paths: List[str]) -> List[Dict]:
        """
        Groups RAW, JPEG/HEIC, and Live Photo files into unified logical assets.
        """
        stems: Dict[str, Dict[str, List[str]]] = {}
        for path in file_paths:
            fname = os.path.basename(path)
            stem = self.extract_stem(fname)
            ext = os.path.splitext(fname)[1].lower()

            if stem not in stems:
                stems[stem] = {"raw": [], "image": [], "video": []}

            if ext in RAW_EXTENSIONS:
                stems[stem]["raw"].append(path)
            elif ext in IMAGE_EXTENSIONS:
                stems[stem]["image"].append(path)
            elif ext in LIVE_PHOTO_VIDEO:
                stems[stem]["video"].append(path)

        assets = []
        for stem, components in stems.items():
            if not components["image"] and not components["raw"]:
                continue

            primary_path = components["image"][0] if components["image"] else components["raw"][0]
            raw_path = components["raw"][0] if components["raw"] else None
            live_video = components["video"][0] if components["video"] else None

            meta = self.extract_exif(primary_path)
            # If JPEG lacked EXIF but paired RAW exists, backfill from RAW
            if raw_path and raw_path != primary_path and not meta.get("cameraModel"):
                raw_meta = self.extract_exif(raw_path)
                for k, v in raw_meta.items():
                    if meta.get(k) is None and v is not None:
                        meta[k] = v

            if raw_path:
                meta["hasRawComponent"] = True
                meta["rawPath"] = raw_path
            if live_video:
                meta["livePhotoVideoPath"] = live_video

            assets.append({
                "displayTitle": os.path.basename(primary_path),
                "primaryPath": primary_path,
                "rawPath": raw_path,
                "liveVideoPath": live_video,
                "components": components,
                "metadata": meta,
                "creationDate": meta.get("dateTimeOriginal", os.path.getmtime(primary_path)),
            })

        assets.sort(key=lambda x: x["creationDate"])
        self.detect_rapid_bursts(assets)
        return assets

    @staticmethod
    def _to_float(val) -> Optional[float]:
        try:
            if isinstance(val, tuple) and len(val) == 2:
                return float(val[0]) / float(val[1]) if val[1] else None
            return float(val)
        except Exception:
            return None

    @classmethod
    def _gps_to_decimal(cls, gps: Dict) -> Optional[Tuple[float, float]]:
        """Converts an EXIF GPSInfo IFD into signed decimal (lat, lng)."""
        def dms(values):
            parts = [cls._to_float(v) for v in values]
            if len(parts) != 3 or any(p is None for p in parts):
                raise ValueError("Invalid DMS")
            return parts[0] + parts[1] / 60.0 + parts[2] / 3600.0
        try:
            # Handle both integer tag keys (1,2,3,4) and string GPSTAGS keys
            lat_vals = gps.get(2) or gps.get("GPSLatitude")
            lng_vals = gps.get(4) or gps.get("GPSLongitude")
            lat_ref = gps.get(1) or gps.get("GPSLatitudeRef") or "N"
            lng_ref = gps.get(3) or gps.get("GPSLongitudeRef") or "E"
            if not lat_vals or not lng_vals:
                return None
            lat = dms(lat_vals)
            lng = dms(lng_vals)
            if str(lat_ref).upper().startswith("S"):
                lat = -lat
            if str(lng_ref).upper().startswith("W"):
                lng = -lng
            if lat == 0 and lng == 0:
                return None
            if not (-90 <= lat <= 90 and -180 <= lng <= 180):
                return None
            return round(lat, 6), round(lng, 6)
        except Exception:
            return None

    @classmethod
    def _apply_exif_dict(cls, meta: Dict, exif_obj) -> None:
        if not exif_obj:
            return
        # Pillow modern getexif() puts shooting params in EXIF IFD (0x8769) and GPS in 0x8825
        items = {}
        try:
            for k, v in exif_obj.items():
                items[k] = v
            if hasattr(exif_obj, "get_ifd"):
                for ifd_id in (0x8769,):
                    sub = exif_obj.get_ifd(ifd_id)
                    if isinstance(sub, dict):
                        items.update(sub)
                gps_ifd = exif_obj.get_ifd(0x8825)
                if isinstance(gps_ifd, dict) and gps_ifd:
                    items[0x8825] = gps_ifd
        except Exception as exc:
            logger.debug("Failed reading EXIF IFD: %s", exc)

        for tag_id, value in items.items():
            tag = TAGS.get(tag_id, tag_id)
            if tag == "GPSInfo" and isinstance(value, dict):
                coords = cls._gps_to_decimal(value)
                if coords:
                    meta["latitude"], meta["longitude"] = coords
            elif tag == "Make":
                meta["cameraMake"] = str(value).strip(" \x00") or meta["cameraMake"]
            elif tag in ("ISOSpeedRatings", "PhotographicSensitivity"):
                try:
                    raw_iso = value[0] if isinstance(value, (tuple, list)) else value
                    meta["iso"] = int(raw_iso)
                except Exception:
                    pass
            elif tag == "FNumber":
                fval = cls._to_float(value)
                if fval and fval > 0:
                    meta["aperture"] = round(fval, 2)
            elif tag == "ExposureTime":
                secs = cls._to_float(value)
                if secs and secs > 0:
                    if secs < 1:
                        meta["shutterSpeed"] = f"1/{round(1 / secs)}s"
                    else:
                        meta["shutterSpeed"] = f"{secs:g}s"
            elif tag == "FocalLength":
                fl = cls._to_float(value)
                if fl and fl > 0:
                    meta["focalLength"] = round(fl, 1)
            elif tag == "Model":
                meta["cameraModel"] = str(value).strip(" \x00") or meta["cameraModel"]
            elif tag == "LensModel":
                meta["lensModel"] = str(value).strip(" \x00") or meta["lensModel"]
            elif tag == "DateTimeOriginal":
                try:
                    dt = datetime.strptime(str(value).strip(" \x00")[:19], "%Y:%m:%d %H:%M:%S")
                    meta["dateTimeOriginal"] = dt.timestamp()
                except Exception:
                    pass

    @classmethod
    def _extract_raw_exif(cls, raw_path: str, meta: Dict) -> None:
        """Reads EXIF from TIFF-based RAW headers (ARW/DNG/NEF/ORF/RW2) or embedded JPEG header."""
        # 1. Try Pillow TIFF header (fast, only parses IFD header, does not decode sensor data)
        try:
            with Image.open(raw_path) as img:
                if not meta["width"]:
                    meta["width"], meta["height"] = img.size
                ex = img.getexif()
                if ex:
                    cls._apply_exif_dict(meta, ex)
                if meta.get("cameraModel") and meta.get("iso"):
                    return
        except Exception as exc:
            logger.debug("TIFF RAW EXIF header read failed for %s: %s", raw_path, exc)

        # 2. Fallback: scan first 512 KB for embedded JPEG EXIF header (covers CR3 / RAF / proprietary RAWs)
        try:
            with open(raw_path, "rb") as f:
                head = f.read(512 * 1024)
            pos = head.find(b"\xff\xd8\xff")
            if pos >= 0:
                with Image.open(io.BytesIO(head[pos:])) as jimg:
                    if not meta["width"]:
                        meta["width"], meta["height"] = jimg.size
                    ex = jimg.getexif()
                    if ex:
                        cls._apply_exif_dict(meta, ex)
        except Exception as exc:
            logger.debug("Embedded JPEG EXIF fallback failed for %s: %s", raw_path, exc)

    def extract_exif(self, image_path: str) -> Dict:
        try:
            mtime = os.path.getmtime(image_path)
        except OSError:
            mtime = 0.0
        meta = {
            "width": 0,
            "height": 0,
            "iso": None,
            "aperture": None,
            "shutterSpeed": None,
            "focalLength": None,
            "cameraModel": None,
            "cameraMake": None,
            "lensModel": None,
            "latitude": None,
            "longitude": None,
            "hasRawComponent": False,
            "dateTimeOriginal": mtime,
        }
        ext = os.path.splitext(image_path)[1].lower()
        if ext in RAW_EXTENSIONS:
            self._extract_raw_exif(image_path, meta)
            return meta
        try:
            with Image.open(image_path) as img:
                meta["width"], meta["height"] = img.size
                # Prefer getexif() (works on JPEG, HEIC, WebP, TIFF), fallback to _getexif()
                exif_obj = img.getexif() if hasattr(img, "getexif") else None
                if exif_obj:
                    self._apply_exif_dict(meta, exif_obj)
                if not meta.get("cameraModel") and hasattr(img, "_getexif"):
                    legacy = img._getexif()
                    if legacy:
                        self._apply_exif_dict(meta, legacy)
        except Exception as exc:
            logger.debug("EXIF extraction failed for %s: %s", image_path, exc)
        return meta

    def detect_rapid_bursts(self, sorted_assets: List[Dict], max_interval_seconds: float = 2.5):
        """Groups photos taken within <= 2.5 seconds into shutter bursts."""
        current_burst = []
        burst_counter = 1

        for asset in sorted_assets:
            if not current_burst:
                current_burst.append(asset)
                continue

            last_time = current_burst[-1]["creationDate"]
            this_time = asset["creationDate"]

            if abs(this_time - last_time) <= max_interval_seconds:
                current_burst.append(asset)
            else:
                if len(current_burst) > 1:
                    burst_id = f"burst_{burst_counter}"
                    for idx, b_asset in enumerate(current_burst):
                        b_asset["burstGroupId"] = burst_id
                        b_asset["isBurstLead"] = (idx == 0)
                        b_asset["burstCount"] = len(current_burst)
                    burst_counter += 1
                current_burst = [asset]

        if len(current_burst) > 1:
            burst_id = f"burst_{burst_counter}"
            for idx, b_asset in enumerate(current_burst):
                b_asset["burstGroupId"] = burst_id
                b_asset["isBurstLead"] = (idx == 0)
                b_asset["burstCount"] = len(current_burst)
