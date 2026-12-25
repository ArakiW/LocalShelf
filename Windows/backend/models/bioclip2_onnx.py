#!/usr/bin/env python3
"""
Windows/backend/models/bioclip2_onnx.py

BioCLIP 2++ Native ONNX Runtime Bird Recognition Engine for LocalShelf Windows (v1.4.0).
Features:
  * DirectML (DirectX 12 GPU), CUDA, and CPU execution providers.
  * Complete 325-species East Asian avian taxonomy with Chinese/English/Latin names,
    56 families, 17 orders, China 2021 National Protection Level (CN-I / CN-II), and habitat guilds.
  * Four inference modes:
      - 'smart':      Multi-view (CLIP center + letterbox + foreground saliency + flip TTA)
                      + adaptive multi-scale tile rescue.
      - 'deep':       14-view 3x3 overlapping spatial pyramid + NMS multi-bird localization
                      (rescues tiny 10% distant birds and detects multiple species in one frame!).
      - 'fast':       Aspect-preserving 2-view mode + GPU-batched `classify_batch_fast`.
      - 'diagnostic': Deterministic 1:1 full-canvas regression mode.
  * Manual ROI crop (`crop={x, y, w, h}`) with flip TTA.
  * Multi-frame Shutter Burst Consensus (`classify_burst`) with Laplacian sharpness keeper ranking.
  * Few-Shot Personal Prototype Adaptation (learns from user-confirmed bird embeddings offline!).
  * Visual 768-dim L2 embedding export for sub-5ms "Find Similar Birds" search.
"""

import os
import sys
import json
import math
import platform
import threading
from typing import Dict, List, Optional, Tuple, Union

# Guard against Windows WMI (Winmgmt) deadlocks in Python 3.13+ platform.uname()
# when onnxruntime queries platform.system() on import; forces instant sys.getwindowsversion() fallback.
if sys.platform == "win32" and hasattr(platform, "_wmi"):
    platform._wmi = None

import numpy as np
from PIL import Image, ImageFilter, ImageOps

try:
    import onnxruntime as ort
except ImportError:
    ort = None

MODULE_DIR = os.path.dirname(os.path.abspath(__file__))
ONNX_PATH = os.path.join(MODULE_DIR, "bioclip2_vit_l14.onnx")
DETECTOR_ONNX_PATH = os.path.join(MODULE_DIR, "bird_detector.onnx")
BIN_PATH = os.path.join(MODULE_DIR, "bioclip2_east_asia_325_taxa_fp32.bin")
MANIFEST_PATH = os.path.join(MODULE_DIR, "bioclip2_east_asia_325_manifest.json")
TAXONOMY_PATH = os.path.join(MODULE_DIR, "east_asia_325_taxonomy.json")

CLIP_MEAN = np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)
CLIP_STD = np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)


def _load_taxonomy_file(path: str = TAXONOMY_PATH) -> Tuple[List[Dict], Dict[str, Dict], Dict[str, Tuple[str, str, str, str]]]:
    records: List[Dict] = []
    by_sci: Dict[str, Dict] = {}
    legacy_zh: Dict[str, Tuple[str, str, str, str]] = {}
    if os.path.isfile(path):
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        for item in data.get("species", []):
            sci = item["scientificName"]
            records.append(item)
            by_sci[sci] = item
            legacy_zh[sci] = (
                item.get("commonNameZH") or sci,
                item.get("commonNameEN") or sci,
                item.get("family") or "Aves",
                item.get("familyZH") or "鸟纲",
            )
    return records, by_sci, legacy_zh


TAXONOMY_LIST, TAXONOMY_BY_SCI, TAXONOMY_ZH = _load_taxonomy_file()


def get_taxon_info(scientific_name: str) -> Dict:
    info = TAXONOMY_BY_SCI.get(scientific_name)
    if info:
        return info
    genus = scientific_name.split(" ")[0] if scientific_name else ""
    return {
        "scientificName": scientific_name,
        "genus": genus,
        "commonNameZH": scientific_name,
        "commonNameEN": scientific_name,
        "family": "Aves",
        "familyZH": "鸟纲",
        "order": "Aves",
        "orderZH": "鸟纲",
        "protectionLevel": "LC",
        "protectionZH": "三有/常见保护",
        "guild": "Birds",
        "guildZH": "鸟类",
        "aliases": [],
    }


def search_taxonomy(query: str = "", family: str = "", protection: str = "", limit: int = 325) -> List[Dict]:
    q = (query or "").strip().lower()
    fam = (family or "").strip().lower()
    prot = (protection or "").strip().upper()
    out = []
    for item in TAXONOMY_LIST:
        if fam and item.get("family", "").lower() != fam and item.get("familyZH", "").lower() != fam:
            continue
        if prot and (item.get("protectionLevel") or "").upper() != prot:
            continue
        if q:
            haystack = " ".join([
                item.get("scientificName", ""),
                item.get("commonNameZH", ""),
                item.get("commonNameEN", ""),
                item.get("family", ""),
                item.get("familyZH", ""),
                item.get("order", ""),
                item.get("orderZH", ""),
                item.get("protectionZH", ""),
                item.get("guildZH", ""),
                " ".join(item.get("aliases", [])),
            ]).lower()
            if q not in haystack:
                continue
        out.append(item)
        if len(out) >= limit:
            break
    return out


def estimate_sharpness(img: Image.Image, crop_box: Optional[Tuple[float, float, float, float]] = None) -> float:
    """
    Fast pure-NumPy Laplacian variance focus sharpness score (0..100).
    Evaluates the subject crop (or center 70% if none) at 384px for fair cross-resolution comparison.
    """
    rgb = img.convert("RGB")
    w, h = rgb.size
    if crop_box:
        x0, y0, x1, y1 = crop_box
        rgb = rgb.crop((
            max(0, int(x0 * w)), max(0, int(y0 * h)),
            min(w, max(int(x0 * w) + 16, int(x1 * w))),
            min(h, max(int(y0 * h) + 16, int(y1 * h))),
        ))
    else:
        mx, my = int(w * 0.15), int(h * 0.15)
        if w - 2 * mx > 32 and h - 2 * my > 32:
            rgb = rgb.crop((mx, my, w - mx, h - my))
    rgb.thumbnail((384, 384), Image.Resampling.BILINEAR)
    arr = np.asarray(rgb, dtype=np.float32)
    gray = 0.299 * arr[:, :, 0] + 0.587 * arr[:, :, 1] + 0.114 * arr[:, :, 2]
    if gray.shape[0] < 5 or gray.shape[1] < 5:
        return 0.0
    lap = (
        -4.0 * gray[1:-1, 1:-1]
        + gray[:-2, 1:-1] + gray[2:, 1:-1]
        + gray[1:-1, :-2] + gray[1:-1, 2:]
    )
    var = float(np.var(lap))
    # Map typical camera sharpness variance (0..2500+) smoothly to 0..100 log scale
    score = 100.0 * (math.log1p(var) / math.log1p(2500.0))
    return round(max(0.0, min(100.0, score)), 1)


def _box_iou(a: Tuple[float, float, float, float], b: Tuple[float, float, float, float]) -> float:
    ix0, iy0 = max(a[0], b[0]), max(a[1], b[1])
    ix1, iy1 = min(a[2], b[2]), min(a[3], b[3])
    iw, ih = max(0.0, ix1 - ix0), max(0.0, iy1 - iy0)
    inter = iw * ih
    if inter <= 0:
        return 0.0
    area_a = max(1e-6, (a[2] - a[0]) * (a[3] - a[1]))
    area_b = max(1e-6, (b[2] - b[0]) * (b[3] - b[1]))
    return inter / (area_a + area_b - inter)


# Representative East Asian migratory guild hints for Geo-Temporal Advisory
_SUMMER_MIGRANT_GENERA = {
    "Terpsiphone", "Oriolus", "Clamator", "Cuculus", "Hierococcyx", "Hirundo", "Cecropis",
    "Delichon", "Merops", "Eurystomus", "Dicrurus", "Pericrocotus", "Lanius", "Ficedula",
    "Cyanoptila", "Muscicapa", "Acrocephalus", "Ixobrychus", "Ardeola",
}
_WINTER_MIGRANT_GENERA = {
    "Grus", "Cygnus", "Anser", "Mareca", "Spatula", "Aythya", "Mergus", "Podiceps",
    "Turdus", "Bombycilla", "Fringilla", "Emberiza", "Phylloscopus", "Tarsiger", "Phoenicurus",
}


def build_geo_temporal_advisory(
    scientific_name: Optional[str],
    lat: Optional[float] = None,
    month: Optional[int] = None,
    place_zh: Optional[str] = None,
) -> Optional[Dict]:
    """
    Returns an informative ornithological geo-temporal & rarity note based on
    photo EXIF capture month, latitude, and China National Wildlife Protection status.
    """
    if not scientific_name:
        return None
    meta = get_taxon_info(scientific_name)
    genus = meta.get("genus") or scientific_name.split(" ")[0]
    prot = meta.get("protectionLevel", "LC")
    guild_zh = meta.get("guildZH") or ""

    season = "留鸟/候鸟"
    note_parts = []
    rarity = "normal"

    if genus in _SUMMER_MIGRANT_GENERA:
        season = "夏候鸟/旅鸟"
        if month in (12, 1, 2) and lat is not None and lat > 26.0:
            rarity = "unusual"
            note_parts.append(f"该种在东亚北纬 {lat:.1f}° 区域多为夏候鸟/迁徙旅鸟，{month}月冬季记录较为罕见，建议核对羽色细节")
        elif month in (4, 5, 9, 10):
            note_parts.append(f"{month}月正值东亚迁徙高峰期，符合{season}出现节律")
    elif genus in _WINTER_MIGRANT_GENERA:
        season = "冬候鸟/旅鸟"
        if month in (6, 7, 8) and lat is not None and lat < 34.0:
            rarity = "unusual"
            note_parts.append(f"该种在低纬度区域多为越冬候鸟，{month}月盛夏记录较少见，建议复核")
        elif month in (11, 12, 1, 2, 3):
            note_parts.append(f"{month}月为东亚越冬季，符合{season}分布节律")

    if prot == "CN-I":
        rarity = "rare_protected"
        note_parts.insert(0, "国家一级重点保护野生动物，极具生态记录价值")
    elif prot == "CN-II":
        if rarity == "normal":
            rarity = "protected"
        note_parts.insert(0, "国家二级重点保护野生动物")

    if place_zh:
        note_parts.append(f"拍摄地：{place_zh}")
    if guild_zh and not note_parts:
        note_parts.append(f"生态类群：{guild_zh}")

    if not note_parts:
        return None
    return {
        "seasonality": season,
        "rarity": rarity,
        "message": " · ".join(note_parts),
    }


class BioCLIP2ONNXClassifier:
    PRESENCE_GATE_COSINE = 0.70

    def __init__(
        self,
        onnx_model_path: str = ONNX_PATH,
        bin_path: str = BIN_PATH,
        manifest_path: str = MANIFEST_PATH,
        taxonomy_path: str = TAXONOMY_PATH,
    ):
        if ort is None:
            raise RuntimeError("onnxruntime is not installed. Please install onnxruntime or onnxruntime-directml.")
        if not os.path.exists(onnx_model_path):
            raise FileNotFoundError(f"BioCLIP 2 ONNX model not found at {onnx_model_path}")

        available_providers = ort.get_available_providers()
        selected_providers = [
            p for p in ("DmlExecutionProvider", "CUDAExecutionProvider", "CPUExecutionProvider")
            if p in available_providers
        ] or available_providers
        use_dml = "DmlExecutionProvider" in selected_providers

        self._infer_lock = threading.RLock()
        sess_opts = ort.SessionOptions()
        sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        if use_dml:
            sess_opts.enable_mem_pattern = False
            sess_opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        self.session = ort.InferenceSession(onnx_model_path, sess_options=sess_opts, providers=selected_providers)
        self.active_provider = self.session.get_providers()[0]

        if not os.path.exists(bin_path):
            raise FileNotFoundError(f"Candidate embeddings binary not found at {bin_path}")
        with open(bin_path, "rb") as f:
            raw_bytes = f.read()
        self.base_candidate_embeddings = np.frombuffer(raw_bytes, dtype=np.float32).reshape(-1, 768)
        norms = np.linalg.norm(self.base_candidate_embeddings, axis=-1, keepdims=True)
        self.base_candidate_embeddings = self.base_candidate_embeddings / np.maximum(norms, 1e-12)
        self.candidate_embeddings = self.base_candidate_embeddings.copy()

        with open(manifest_path, "r", encoding="utf-8") as f:
            self.manifest = json.load(f)
        self.ordered_taxa: List[str] = self.manifest["orderedTaxonIDs"]
        self._taxon_to_idx: Dict[str, int] = {sp: i for i, sp in enumerate(self.ordered_taxa)}
        self.temperature = float(self.manifest.get("temperatureScale", 100.0))

        self.taxonomy_list, self.taxonomy_by_sci, _ = _load_taxonomy_file(taxonomy_path)
        self._taxa_genera = [sp.split(" ")[0] for sp in self.ordered_taxa]
        self._taxa_families = [self._meta(sp)["family"] for sp in self.ordered_taxa]
        self.personal_prototype_count = 0
        self.personal_prototype_species: set = set()

        # Optional Stage-1 drop-in offline ONNX Bird Detector (YOLOv8/YOLOv11/MegaDetector)
        self.detector_session = None
        self.detector_input_name = None
        self.detector_size = 640
        self.has_external_detector = False
        self.detector_mode = "14-View Spatial Pyramid + Stage-2 Saliency"
        if os.path.isfile(DETECTOR_ONNX_PATH):
            try:
                det_opts = ort.SessionOptions()
                det_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
                if use_dml:
                    det_opts.enable_mem_pattern = False
                    det_opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
                self.detector_session = ort.InferenceSession(DETECTOR_ONNX_PATH, sess_options=det_opts, providers=selected_providers)
                inp = self.detector_session.get_inputs()[0]
                self.detector_input_name = inp.name
                if len(inp.shape) == 4 and isinstance(inp.shape[2], int) and inp.shape[2] >= 320:
                    self.detector_size = int(inp.shape[2])
                self.has_external_detector = True
                self.detector_mode = f"Two-Stage ONNX Detector ({os.path.basename(DETECTOR_ONNX_PATH)}) + BioCLIP 2"
            except Exception as e:
                print(f"Optional bird_detector.onnx ignored: {e}", flush=True)
                self.detector_session = None

    def detect_birds_onnx(
        self,
        img: Image.Image,
        conf_thresh: float = 0.25,
        iou_thresh: float = 0.45,
        max_boxes: int = 8,
    ) -> List[Tuple[float, float, float, float, float]]:
        """
        Optional Stage-1 YOLO/MegaDetector ONNX inference (pure NumPy letterbox + NMS).
        Returns normalized (x0, y0, x1, y1, det_conf) boxes padded slightly for BioCLIP 2 plumage context.
        Automatically picks COCO class 14 ('bird') for 80-class models or class 0 for single-class bird detectors.
        """
        if self.detector_session is None:
            return []
        w, h = img.size
        sz = self.detector_size
        scale = min(sz / max(w, 1), sz / max(h, 1))
        nw, nh = max(1, int(round(w * scale))), max(1, int(round(h * scale)))
        pad_x = (sz - nw) // 2
        pad_y = (sz - nh) // 2
        canvas = Image.new("RGB", (sz, sz), (114, 114, 114))
        canvas.paste(img.resize((nw, nh), Image.Resampling.BILINEAR), (pad_x, pad_y))
        arr = np.asarray(canvas, dtype=np.float32) / 255.0
        inp = np.expand_dims(np.transpose(arr, (2, 0, 1)), axis=0)

        with self._infer_lock:
            out = self.detector_session.run(None, {self.detector_input_name: inp})[0]
        pred = np.squeeze(out, axis=0)
        if pred.ndim != 2:
            return []
        # YOLOv8/v11 outputs [4+C, N]; transpose to [N, 4+C]
        if pred.shape[0] < pred.shape[1] and pred.shape[0] <= 100:
            pred = pred.T
        n_cols = pred.shape[1]
        if n_cols < 5:
            return []

        # Standard YOLOv8/11: [cx, cy, bw, bh, cls0..clsC-1]; YOLOv5/MD: [cx, cy, bw, bh, obj, cls...]
        if n_cols == 84:
            scores = pred[:, 4 + 14]  # COCO bird class = 14
        elif n_cols == 85:
            scores = pred[:, 4] * pred[:, 5 + 14]
        elif n_cols == 5:
            scores = pred[:, 4]
        else:
            # Generic 1..N class bird/animal detector
            scores = pred[:, 4:].max(axis=1)

        mask = scores >= conf_thresh
        if not np.any(mask):
            return []
        sub = pred[mask]
        sub_scores = scores[mask]
        cx, cy, bw, bh = sub[:, 0], sub[:, 1], sub[:, 2], sub[:, 3]
        # Convert from letterbox pixels back to normalized [0..1] original image coords
        x0 = (cx - bw * 0.5 - pad_x) / max(nw, 1)
        y0 = (cy - bh * 0.5 - pad_y) / max(nh, 1)
        x1 = (cx + bw * 0.5 - pad_x) / max(nw, 1)
        y1 = (cy + bh * 0.5 - pad_y) / max(nh, 1)

        order = np.argsort(-sub_scores)
        kept_boxes: List[Tuple[float, float, float, float, float]] = []
        for idx in order:
            bx0 = max(0.0, min(1.0, float(x0[idx])))
            by0 = max(0.0, min(1.0, float(y0[idx])))
            bx1 = max(0.0, min(1.0, float(x1[idx])))
            by1 = max(0.0, min(1.0, float(y1[idx])))
            if bx1 - bx0 < 0.02 or by1 - by0 < 0.02:
                continue
            cand_box = (bx0, by0, bx1, by1)
            if any(_box_iou(cand_box, (k[0], k[1], k[2], k[3])) > iou_thresh for k in kept_boxes):
                continue
            # Add gentle 10% context margin around detected bird for BioCLIP 2
            mx, my = (bx1 - bx0) * 0.10, (by1 - by0) * 0.10
            kept_boxes.append((
                max(0.0, bx0 - mx), max(0.0, by0 - my),
                min(1.0, bx1 + mx), min(1.0, by1 + my),
                float(sub_scores[idx]),
            ))
            if len(kept_boxes) >= max_boxes:
                break
        return kept_boxes

    def update_personal_prototypes(self, species_to_vectors: Dict[str, List[np.ndarray]], alpha: float = 0.10):
        """
        Few-Shot Offline Prototype Adaptation:
        Blends user-confirmed 768-dim visual centroids into the text prototype matrix
        with gentle weight `alpha` so the model adapts to local subspecies/lenses without overfitting.
        """
        adapted = self.base_candidate_embeddings.copy()
        boosted = set()
        for sci, vecs in species_to_vectors.items():
            idx = self._taxon_to_idx.get(sci)
            if idx is None or not vecs:
                continue
            mat = np.stack([v.astype(np.float32) for v in vecs], axis=0)
            centroid = mat.mean(axis=0)
            cnorm = np.linalg.norm(centroid)
            if cnorm < 1e-8:
                continue
            centroid /= cnorm
            # Scale alpha gently with confirmation count (1 confirmation -> 0.06, 3+ -> alpha)
            eff_alpha = min(alpha, 0.04 + 0.02 * len(vecs))
            blended = (1.0 - eff_alpha) * adapted[idx] + eff_alpha * centroid
            blended /= max(float(np.linalg.norm(blended)), 1e-12)
            adapted[idx] = blended
            boosted.add(sci)
        with self._infer_lock:
            self.candidate_embeddings = adapted
            self.personal_prototype_species = boosted
            self.personal_prototype_count = len(boosted)

    def _meta(self, scientific_name: str) -> Dict:
        return self.taxonomy_by_sci.get(scientific_name) or get_taxon_info(scientific_name)

    # ------------------------------------------------------------------
    # Preprocessing & Saliency
    # ------------------------------------------------------------------

    @staticmethod
    def _ensure_rgb(img_input: Union[str, Image.Image]) -> Image.Image:
        if isinstance(img_input, str):
            with Image.open(img_input) as src:
                src.load()
                img = ImageOps.exif_transpose(src)
                return img.convert("RGB")
        return img_input.convert("RGB")

    @staticmethod
    def _image_to_chw(img: Image.Image) -> np.ndarray:
        im = img.resize((224, 224), Image.Resampling.BICUBIC)
        arr = np.asarray(im, dtype=np.float32) / 255.0
        arr = (arr - CLIP_MEAN) / CLIP_STD
        return np.transpose(arr, (2, 0, 1))

    def preprocess_image(self, img_input: Union[str, Image.Image]) -> np.ndarray:
        img = self._ensure_rgb(img_input)
        sq = self._letterbox_square(img)
        return np.expand_dims(self._image_to_chw(sq), axis=0)

    @staticmethod
    def _clip_center_crop(img: Image.Image) -> Tuple[Image.Image, Tuple[float, float, float, float]]:
        w, h = img.size
        scale = 224.0 / max(1, min(w, h))
        nw = max(224, int(round(w * scale)))
        nh = max(224, int(round(h * scale)))
        im = img.resize((nw, nh), Image.Resampling.BICUBIC)
        left = (nw - 224) // 2
        top = (nh - 224) // 2
        cropped = im.crop((left, top, left + 224, top + 224))
        if w >= h:
            x0 = (w - h) / (2.0 * w)
            box = (x0, 0.0, 1.0 - x0, 1.0)
        else:
            y0 = (h - w) / (2.0 * h)
            box = (0.0, y0, 1.0, 1.0 - y0)
        return cropped, box

    @staticmethod
    def _letterbox_square(img: Image.Image) -> Image.Image:
        w, h = img.size
        if w == h:
            return img
        m = max(w, h)
        canvas = Image.new("RGB", (m, m), (123, 117, 104))
        canvas.paste(img, ((m - w) // 2, (m - h) // 2))
        return canvas

    @staticmethod
    def _estimate_saliency_box(img: Image.Image) -> Tuple[float, float, float, float]:
        small = img.copy()
        small.thumbnail((160, 160), Image.Resampling.BILINEAR)
        sw, sh = small.size
        if sw < 12 or sh < 12:
            return (0.0, 0.0, 1.0, 1.0)
        arr = np.asarray(small, dtype=np.float32) / 255.0
        gray = 0.299 * arr[:, :, 0] + 0.587 * arr[:, :, 1] + 0.114 * arr[:, :, 2]
        gx = np.abs(np.diff(gray, axis=1, prepend=gray[:, :1]))
        gy = np.abs(np.diff(gray, axis=0, prepend=gray[:1, :]))
        grad = np.sqrt(gx * gx + gy * gy)

        border = np.concatenate([arr[0, :], arr[-1, :], arr[:, 0], arr[:, -1]], axis=0)
        bg_med = np.median(border, axis=0)
        color_dist = np.linalg.norm(arr - bg_med, axis=2)

        g_norm = grad / (float(np.percentile(grad, 99)) + 1e-6)
        c_norm = color_dist / (float(np.percentile(color_dist, 99)) + 1e-6)
        sal = 0.65 * g_norm + 0.35 * c_norm
        sal[int(sh * 0.90):, :] *= 0.25

        sal_u8 = np.clip(sal * 255.0, 0, 255).astype(np.uint8)
        sal_blur = Image.fromarray(sal_u8).filter(ImageFilter.GaussianBlur(radius=4))
        s = np.asarray(sal_blur, dtype=np.float32) / 255.0
        s_max = float(s.max())
        if s_max < 1e-4:
            return (0.0, 0.0, 1.0, 1.0)

        thresh = max(float(np.percentile(s, 84)), s_max * 0.42)
        ys, xs = np.where(s >= thresh)
        if len(xs) < 10:
            return (0.0, 0.0, 1.0, 1.0)

        x0, x1 = float(xs.min()) / sw, float(xs.max() + 1) / sw
        y0, y1 = float(ys.min()) / sh, float(ys.max() + 1) / sh
        bw, bh = x1 - x0, y1 - y0
        x0 = max(0.0, x0 - bw * 0.12 - 0.03)
        y0 = max(0.0, y0 - bh * 0.12 - 0.03)
        x1 = min(1.0, x1 + bw * 0.12 + 0.03)
        y1 = min(1.0, y1 + bh * 0.12 + 0.03)
        if (x1 - x0) < 0.12 or (y1 - y0) < 0.12:
            return (0.0, 0.0, 1.0, 1.0)
        return (x0, y0, x1, y1)

    @classmethod
    def _crop_normalized(cls, img: Image.Image, box: Tuple[float, float, float, float]) -> Image.Image:
        w, h = img.size
        x0, y0, x1, y1 = box
        px0 = max(0, min(w - 1, int(round(x0 * w))))
        py0 = max(0, min(h - 1, int(round(y0 * h))))
        px1 = max(px0 + 8, min(w, int(round(x1 * w))))
        py1 = max(py0 + 8, min(h, int(round(y1 * h))))
        return cls._letterbox_square(img.crop((px0, py0, px1, py1)))

    @staticmethod
    def _parse_manual_crop(crop: Optional[Dict]) -> Optional[Tuple[float, float, float, float]]:
        if not isinstance(crop, dict):
            return None
        try:
            x = float(crop.get("x", 0.0))
            y = float(crop.get("y", 0.0))
            cw = float(crop.get("w", 0.0))
            ch = float(crop.get("h", 0.0))
        except (TypeError, ValueError):
            return None
        if cw < 0.02 or ch < 0.02:
            return None
        x0 = max(0.0, min(0.98, x))
        y0 = max(0.0, min(0.98, y))
        x1 = max(x0 + 0.02, min(1.0, x + cw))
        y1 = max(y0 + 0.02, min(1.0, y + ch))
        return (x0, y0, x1, y1)

    def encode_image(self, img_tensor: np.ndarray) -> np.ndarray:
        arr = np.ascontiguousarray(img_tensor, dtype=np.float32)
        with self._infer_lock:
            outputs = self.session.run(["embedding"], {"image": arr})
        emb = outputs[0]
        norm = np.linalg.norm(emb, axis=-1, keepdims=True)
        return emb / np.maximum(norm, 1e-12)

    @staticmethod
    def _fuse_embeddings(embs: np.ndarray, peaks: np.ndarray, sharp_scale: float = 25.0) -> np.ndarray:
        """Peak-cosine softmax fusion of multi-view L2 embeddings -> normalized (1, D) vector."""
        weights = np.exp((peaks - peaks.max()) * sharp_scale)
        weights /= weights.sum()
        fused = (embs * weights[:, None]).sum(axis=0, keepdims=True)
        fused /= np.maximum(np.linalg.norm(fused, axis=-1, keepdims=True), 1e-12)
        return fused

    def _active_matrix(self, use_personal_prototypes: bool = True) -> np.ndarray:
        with self._infer_lock:
            return self.candidate_embeddings if use_personal_prototypes else self.base_candidate_embeddings

    # ------------------------------------------------------------------
    # Result Builder
    # ------------------------------------------------------------------

    def _build_result(
        self,
        sims: np.ndarray,
        peak_cosine: float,
        image_width: int,
        image_height: int,
        presence_gate_bypassed: bool,
        min_species_confidence: float,
        min_genus_confidence: float,
        min_family_confidence: float,
        top_k: int,
        mode: str,
        views_evaluated: int,
        used_adaptive_tiles: bool,
        manual_crop_applied: bool,
        detected_box: Tuple[float, float, float, float],
        detected_label: str,
        presence_gate_cosine: Optional[float] = None,
        sharpness: Optional[float] = None,
        detections: Optional[List[Dict]] = None,
        embedding_vec: Optional[np.ndarray] = None,
        personal_boosted: bool = False,
    ) -> Dict:
        gate_threshold = self.PRESENCE_GATE_COSINE if presence_gate_cosine is None else float(presence_gate_cosine)
        logits = self.temperature * sims
        exp_logits = np.exp(logits - np.max(logits))
        probs = exp_logits / np.sum(exp_logits)

        top_indices = np.argsort(probs)[::-1][:top_k]
        top1_idx = int(top_indices[0])
        top2_idx = int(top_indices[1]) if len(top_indices) > 1 else top1_idx
        top1_species = self.ordered_taxa[top1_idx]
        top1_conf = float(probs[top1_idx])
        top2_conf = float(probs[top2_idx])
        top1_logit = float(logits[top1_idx])
        top1_cosine = float(sims[top1_idx])

        nz = probs[probs > 1e-12]
        entropy = float(-np.sum(nz * np.log(nz)) / math.log(len(probs))) if len(probs) > 1 else 0.0
        margin = float(top1_conf - top2_conf)

        candidates = []
        for idx in top_indices:
            i = int(idx)
            sp = self.ordered_taxa[i]
            m = self._meta(sp)
            candidates.append({
                "scientificName": sp,
                "commonNameZH": m["commonNameZH"],
                "commonNameEN": m["commonNameEN"],
                "family": m["family"],
                "familyZH": m["familyZH"],
                "order": m["order"],
                "orderZH": m["orderZH"],
                "protectionLevel": m.get("protectionLevel", "LC"),
                "protectionZH": m.get("protectionZH", "三有/常见保护"),
                "guild": m.get("guild", ""),
                "guildZH": m.get("guildZH", ""),
                "confidence": float(probs[i]),
                "cosine": float(sims[i]),
                "logit": float(logits[i]),
            })

        gate_passed = peak_cosine >= gate_threshold
        if presence_gate_bypassed:
            gate_status = "BYPASSED (Diagnostic Mode)"
        elif gate_passed:
            gate_status = f"PASSED (peak cosine {peak_cosine:.3f} >= {gate_threshold:.2f})"
        else:
            gate_status = f"REJECTED (peak cosine {peak_cosine:.3f} < {gate_threshold:.2f}, no bird detected)"

        top_meta = self._meta(top1_species)
        genus = top_meta["genus"]
        family = top_meta["family"]
        family_zh = top_meta["familyZH"]
        order = top_meta["order"]
        order_zh = top_meta["orderZH"]

        genus_conf = float(sum(probs[i] for i, g in enumerate(self._taxa_genera) if g == genus))
        family_conf = float(sum(probs[i] for i, f in enumerate(self._taxa_families) if f == family))

        if not gate_passed and not presence_gate_bypassed:
            emitted_state = "NO_BIRD_DETECTED"
            emitted_sci = None
            emitted_zh = "未检测到鸟类"
            emitted_en = "No bird detected"
            emitted_rank = None
            emitted_conf = top1_conf
        elif top1_conf >= min_species_confidence:
            emitted_state = "SPECIES_CANDIDATE"
            emitted_sci = top1_species
            emitted_zh = top_meta["commonNameZH"]
            emitted_en = top_meta["commonNameEN"]
            emitted_rank = "Species"
            emitted_conf = top1_conf
        elif genus_conf >= min_genus_confidence:
            emitted_state = "GENUS_CANDIDATE"
            emitted_sci = f"{genus} sp."
            emitted_zh = f"{genus} 属 ({family_zh}·物种待确认)"
            emitted_en = f"{genus} sp. (species unconfirmed)"
            emitted_rank = "Genus"
            emitted_conf = genus_conf
        elif family_conf >= min_family_confidence:
            emitted_state = "FAMILY_CANDIDATE"
            emitted_sci = f"{family} sp."
            emitted_zh = f"{family_zh} ({family}·物种待确认)"
            emitted_en = f"{family} sp. (species unconfirmed)"
            emitted_rank = "Family"
            emitted_conf = family_conf
        else:
            emitted_state = "UNIDENTIFIED_BIRD"
            emitted_sci = "Aves indet."
            emitted_zh = "未识别鸟类"
            emitted_en = "Unidentified Bird"
            emitted_rank = "Class"
            emitted_conf = top1_conf

        if emitted_state == "NO_BIRD_DETECTED":
            confidence_tier = "NONE"
        elif top1_conf >= 0.80 and margin >= 0.50:
            confidence_tier = "HIGH"
        elif top1_conf >= 0.55 and margin >= 0.20:
            confidence_tier = "MODERATE"
        elif emitted_state in ("SPECIES_CANDIDATE", "GENUS_CANDIDATE", "FAMILY_CANDIDATE"):
            confidence_tier = "AMBIGUOUS"
        else:
            confidence_tier = "LOW"

        look_alike_alert = None
        if emitted_state != "NO_BIRD_DETECTED" and len(candidates) >= 2 and (top2_conf >= 0.15 or margin < 0.25):
            c1, c2 = candidates[0], candidates[1]
            look_alike_alert = (
                f"近似种提示：{c1['commonNameZH']} ({c1['confidence']*100:.1f}%) 与 "
                f"{c2['commonNameZH']} ({c2['confidence']*100:.1f}%) 特征接近，建议放大羽毛细节或框选头部复核。"
            )

        bx0, by0, bx1, by1 = detected_box
        res = {
            "status": "SUCCESS",
            "activeProvider": f"BioCLIP2ONNXClassifier ({self.active_provider})",
            "inferenceMode": mode,
            "viewsEvaluated": views_evaluated,
            "usedAdaptiveTiles": used_adaptive_tiles,
            "manualCropApplied": manual_crop_applied,
            "personalPrototypeBoosted": bool(personal_boosted and top1_species in self.personal_prototype_species),
            "personalPrototypeCount": self.personal_prototype_count,
            "sharpnessScore": sharpness,
            "detectedCrop": {
                "x": round(bx0, 4),
                "y": round(by0, 4),
                "w": round(bx1 - bx0, 4),
                "h": round(by1 - by0, 4),
                "label": detected_label,
                "peakCosine": round(peak_cosine, 4),
            },
            "detections": detections or [],
            "presenceGateStatus": gate_status,
            "presenceGatePassed": bool(gate_passed or presence_gate_bypassed),
            "top1Cosine": top1_cosine,
            "peakCosine": peak_cosine,
            "marginTop1Top2": margin,
            "entropy": round(entropy, 4),
            "confidenceTier": confidence_tier,
            "lookAlikeAlert": look_alike_alert,
            "genus": genus,
            "genusConfidence": genus_conf,
            "family": family if emitted_state != "NO_BIRD_DETECTED" else None,
            "familyZH": family_zh if emitted_state != "NO_BIRD_DETECTED" else None,
            "familyConfidence": family_conf,
            "order": order if emitted_state != "NO_BIRD_DETECTED" else None,
            "orderZH": order_zh if emitted_state != "NO_BIRD_DETECTED" else None,
            "protectionLevel": top_meta.get("protectionLevel") if emitted_state == "SPECIES_CANDIDATE" else None,
            "protectionZH": top_meta.get("protectionZH") if emitted_state == "SPECIES_CANDIDATE" else None,
            "guild": top_meta.get("guild") if emitted_state != "NO_BIRD_DETECTED" else None,
            "guildZH": top_meta.get("guildZH") if emitted_state != "NO_BIRD_DETECTED" else None,
            "imageWidth": image_width,
            "imageHeight": image_height,
            "emittedState": emitted_state,
            "emittedScientificName": emitted_sci,
            "emittedCommonNameZH": emitted_zh,
            "emittedCommonNameEN": emitted_en,
            "emittedTaxonRank": emitted_rank,
            "emittedConfidence": emitted_conf,
            "rawTop1Species": top1_species,
            "rawTop1Confidence": top1_conf,
            "rawTop1Logit": top1_logit,
            "candidateVocabularySize": len(self.ordered_taxa),
            "candidates": candidates,
        }
        if embedding_vec is not None:
            res["_embedding"] = embedding_vec.astype(np.float32)
        return res

    # ------------------------------------------------------------------
    # Single-Photo Classification (smart / deep / fast / diagnostic / manual ROI)
    # ------------------------------------------------------------------

    def classify(
        self,
        img_input: Union[str, Image.Image],
        presence_gate_bypassed: bool = False,
        min_species_confidence: float = 0.45,
        min_genus_confidence: float = 0.30,
        min_family_confidence: float = 0.40,
        top_k: int = 8,
        mode: str = "smart",
        crop: Optional[Dict] = None,
        presence_gate_cosine: Optional[float] = None,
        use_personal_prototypes: bool = True,
        return_embedding: bool = False,
    ) -> Dict:
        img = self._ensure_rgb(img_input)
        image_width, image_height = img.size
        manual_box = self._parse_manual_crop(crop)
        mode = (mode or "smart").lower()
        if mode not in ("smart", "deep", "fast", "diagnostic"):
            mode = "smart"
        cand_mat = self._active_matrix(use_personal_prototypes)
        p_active = use_personal_prototypes and self.personal_prototype_count > 0

        # 1. Manual ROI crop mode
        if manual_box is not None:
            x0, y0, x1, y1 = manual_box
            bw, bh = x1 - x0, y1 - y0
            pad_box = (
                max(0.0, x0 - bw * 0.05), max(0.0, y0 - bh * 0.05),
                min(1.0, x1 + bw * 0.05), min(1.0, y1 + bh * 0.05),
            )
            roi_sq = self._crop_normalized(img, pad_box)
            roi_cc, _ = self._clip_center_crop(img.crop((
                int(round(x0 * image_width)), int(round(y0 * image_height)),
                max(int(round(x0 * image_width)) + 8, int(round(x1 * image_width))),
                max(int(round(y0 * image_height)) + 8, int(round(y1 * image_height))),
            )))
            views = [roi_sq, ImageOps.mirror(roi_sq), roi_cc]
            batch = np.stack([self._image_to_chw(v) for v in views], axis=0)
            embs = self.encode_image(batch)
            sims_each = embs @ cand_mat.T
            peaks = sims_each.max(axis=1)
            fused = self._fuse_embeddings(embs, peaks, sharp_scale=25.0)
            sims = (fused @ cand_mat.T)[0]
            return self._build_result(
                sims=sims, peak_cosine=float(peaks.max()),
                image_width=image_width, image_height=image_height,
                presence_gate_bypassed=presence_gate_bypassed,
                min_species_confidence=min_species_confidence,
                min_genus_confidence=min_genus_confidence,
                min_family_confidence=min_family_confidence,
                top_k=top_k, mode="manual_crop", views_evaluated=len(views),
                used_adaptive_tiles=False, manual_crop_applied=True,
                detected_box=manual_box, detected_label="manual_roi",
                presence_gate_cosine=presence_gate_cosine,
                sharpness=estimate_sharpness(img, manual_box),
                embedding_vec=fused[0] if return_embedding else None,
                personal_boosted=p_active,
            )

        # 2. Diagnostic 1:1 full-canvas mode
        if mode == "diagnostic":
            sq = self._letterbox_square(img)
            emb = self.encode_image(np.expand_dims(self._image_to_chw(sq), axis=0))
            sims = (emb @ cand_mat.T)[0]
            return self._build_result(
                sims=sims, peak_cosine=float(sims.max()),
                image_width=image_width, image_height=image_height,
                presence_gate_bypassed=presence_gate_bypassed,
                min_species_confidence=min_species_confidence,
                min_genus_confidence=min_genus_confidence,
                min_family_confidence=min_family_confidence,
                top_k=top_k, mode="diagnostic", views_evaluated=1,
                used_adaptive_tiles=False, manual_crop_applied=False,
                detected_box=(0.0, 0.0, 1.0, 1.0), detected_label="full_frame",
                presence_gate_cosine=presence_gate_cosine,
                sharpness=estimate_sharpness(img),
                embedding_vec=emb[0] if return_embedding else None,
                personal_boosted=p_active,
            )

        # 3. Fast mode (2 views)
        if mode == "fast":
            v_cc, cc_box = self._clip_center_crop(img)
            v_lb = self._letterbox_square(img)
            batch = np.stack([self._image_to_chw(v_cc), self._image_to_chw(v_lb)], axis=0)
            embs = self.encode_image(batch)
            sims_each = embs @ cand_mat.T
            peaks = sims_each.max(axis=1)
            fused = self._fuse_embeddings(embs, peaks, sharp_scale=25.0)
            sims = (fused @ cand_mat.T)[0]
            best_i = int(np.argmax(peaks))
            win_box = cc_box if best_i == 0 else (0.0, 0.0, 1.0, 1.0)
            return self._build_result(
                sims=sims, peak_cosine=float(peaks.max()),
                image_width=image_width, image_height=image_height,
                presence_gate_bypassed=presence_gate_bypassed,
                min_species_confidence=min_species_confidence,
                min_genus_confidence=min_genus_confidence,
                min_family_confidence=min_family_confidence,
                top_k=top_k, mode="fast", views_evaluated=2,
                used_adaptive_tiles=False, manual_crop_applied=False,
                detected_box=win_box, detected_label="center" if best_i == 0 else "full",
                presence_gate_cosine=presence_gate_cosine,
                sharpness=estimate_sharpness(img, win_box),
                embedding_vec=fused[0] if return_embedding else None,
                personal_boosted=p_active,
            )

        # 4. Deep Multi-Bird Spatial Pyramid Mode (Optional Stage-1 ONNX Detector OR 14-view + Stage-2 Saliency)
        if mode == "deep":
            gate_thr = self.PRESENCE_GATE_COSINE if presence_gate_cosine is None else float(presence_gate_cosine)

            # Optional Stage-1 drop-in ONNX Bird Detector path (when bird_detector.onnx is present)
            det_boxes = self.detect_birds_onnx(img, max_boxes=8) if self.has_external_detector else []
            if det_boxes:
                det_views = []
                det_meta = []
                for di, (dx0, dy0, dx1, dy1, dconf) in enumerate(det_boxes):
                    crop_im = self._crop_normalized(img, (dx0, dy0, dx1, dy1))
                    det_views.append(crop_im)
                    det_views.append(ImageOps.mirror(crop_im))
                    det_meta.append((di, (dx0, dy0, dx1, dy1), dconf))
                d_batch = np.stack([self._image_to_chw(v) for v in det_views], axis=0)
                d_embs = self.encode_image(d_batch)
                d_sims = d_embs @ cand_mat.T
                clean_dets = []
                fused_vecs = []
                fused_peaks = []
                fused_boxes = []
                for di, btuple, dconf in det_meta:
                    pair_e = d_embs[2 * di : 2 * di + 2]
                    pair_p = d_sims[2 * di : 2 * di + 2].max(axis=1)
                    fe = pair_e.mean(axis=0)
                    fe /= max(float(np.linalg.norm(fe)), 1e-12)
                    fsim = fe @ cand_mat.T
                    pk = float(pair_p.max())
                    if pk < gate_thr and not presence_gate_bypassed:
                        continue
                    lgt = self.temperature * fsim
                    pr = np.exp(lgt - np.max(lgt))
                    pr /= np.sum(pr)
                    sp_idx = int(np.argmax(pr))
                    sp = self.ordered_taxa[sp_idx]
                    m = self._meta(sp)
                    clean_dets.append({
                        "box": {
                            "x": round(btuple[0], 4), "y": round(btuple[1], 4),
                            "w": round(btuple[2] - btuple[0], 4), "h": round(btuple[3] - btuple[1], 4),
                        },
                        "label": f"onnx_det_{di + 1}",
                        "detectorConf": round(dconf, 3),
                        "peakCosine": pk,
                        "scientificName": sp,
                        "commonNameZH": m["commonNameZH"],
                        "commonNameEN": m["commonNameEN"],
                        "family": m["family"],
                        "familyZH": m["familyZH"],
                        "protectionLevel": m.get("protectionLevel", "LC"),
                        "protectionZH": m.get("protectionZH", ""),
                        "confidence": float(pr[sp_idx]),
                        "refined": True,
                    })
                    fused_vecs.append(fe)
                    fused_peaks.append(pk)
                    fused_boxes.append(btuple)
                if clean_dets:
                    order_d = sorted(range(len(clean_dets)), key=lambda i: -fused_peaks[i])
                    clean_dets = [clean_dets[i] for i in order_d]
                    best_i0 = order_d[0]
                    best_b0 = fused_boxes[best_i0]
                    sims_best = fused_vecs[best_i0] @ cand_mat.T
                    return self._build_result(
                        sims=sims_best, peak_cosine=float(max(fused_peaks)),
                        image_width=image_width, image_height=image_height,
                        presence_gate_bypassed=presence_gate_bypassed,
                        min_species_confidence=min_species_confidence,
                        min_genus_confidence=min_genus_confidence,
                        min_family_confidence=min_family_confidence,
                        top_k=top_k, mode="deep_detector", views_evaluated=len(det_views),
                        used_adaptive_tiles=True, manual_crop_applied=False,
                        detected_box=best_b0, detected_label="onnx_detector",
                        presence_gate_cosine=presence_gate_cosine,
                        sharpness=estimate_sharpness(img, best_b0),
                        detections=clean_dets,
                        embedding_vec=fused_vecs[best_i0] if return_embedding else None,
                        personal_boosted=p_active,
                    )

            v_cc, cc_box = self._clip_center_crop(img)
            v_lb = self._letterbox_square(img)
            sal_box = self._estimate_saliency_box(img)
            v_sal = self._crop_normalized(img, sal_box)

            # 3x3 overlapping spatial grid (44% x 44% tiles) + 2 inner zooms
            grid_defs = []
            for r, y0 in enumerate((0.0, 0.28, 0.56)):
                for c, x0 in enumerate((0.0, 0.28, 0.56)):
                    grid_defs.append((f"grid_{r}_{c}", (x0, y0, min(1.0, x0 + 0.44), min(1.0, y0 + 0.44))))
            grid_defs.append(("zoom_center", (0.20, 0.20, 0.80, 0.80)))
            grid_defs.append(("zoom_upper", (0.22, 0.06, 0.78, 0.62)))

            views = [v_lb, v_cc, v_sal] + [self._crop_normalized(img, b) for _, b in grid_defs]
            boxes = [(0.0, 0.0, 1.0, 1.0), cc_box, sal_box] + [b for _, b in grid_defs]
            labels = ["full", "center", "saliency"] + [lbl for lbl, _ in grid_defs]

            batch = np.stack([self._image_to_chw(v) for v in views], axis=0)
            embs = self.encode_image(batch)
            sims_each = embs @ cand_mat.T
            peaks = sims_each.max(axis=1)

            # NMS over spatial tiles (indices 3..13) to propose distinct bird detections!
            proposals = []
            for i in range(3, len(views)):
                pk = float(peaks[i])
                if pk < gate_thr:
                    continue
                lgt = self.temperature * sims_each[i]
                pr = np.exp(lgt - np.max(lgt))
                pr /= np.sum(pr)
                sp_idx = int(np.argmax(pr))
                sp = self.ordered_taxa[sp_idx]
                m = self._meta(sp)
                proposals.append({
                    "idx": i,
                    "box_tuple": boxes[i],
                    "label": labels[i],
                    "peakCosine": pk,
                    "scientificName": sp,
                    "commonNameZH": m["commonNameZH"],
                    "commonNameEN": m["commonNameEN"],
                    "family": m["family"],
                    "familyZH": m["familyZH"],
                    "protectionLevel": m.get("protectionLevel", "LC"),
                    "protectionZH": m.get("protectionZH", ""),
                    "confidence": float(pr[sp_idx]),
                })
            proposals.sort(key=lambda x: -x["peakCosine"])
            kept = []
            top_prop_cos = proposals[0]["peakCosine"] if proposals else 0.0
            for p in proposals:
                # For secondary birds, require strong species confidence & avoid partial-bird spillover from adjacent tiles
                if kept:
                    if p["confidence"] < 0.48 or p["peakCosine"] < max(gate_thr, top_prop_cos - 0.04):
                        continue
                    if any(_box_iou(p["box_tuple"], k["box_tuple"]) > 0.16 for k in kept):
                        continue
                bx0, by0, bx1, by1 = p["box_tuple"]
                kept.append({
                    **p,
                    "box": {"x": round(bx0, 4), "y": round(by0, 4), "w": round(bx1 - bx0, 4), "h": round(by1 - by0, 4)},
                })
                if len(kept) >= 6:
                    break

            # Stage-2 Iterative Saliency Refinement inside each winning deep tile:
            # Snaps loose 44% grid boxes tightly onto tiny distant birds (<10% frame area) and re-scores in 1 GPU batch!
            extra_embs_list = []
            extra_peaks_list = []
            if kept:
                refined_imgs = []
                refined_meta = []
                for k_idx, det in enumerate(kept):
                    tx0, ty0, tx1, ty1 = det["box_tuple"]
                    tw, th = tx1 - tx0, ty1 - ty0
                    tile_raw = img.crop((
                        max(0, int(round(tx0 * image_width))),
                        max(0, int(round(ty0 * image_height))),
                        min(image_width, max(8, int(round(tx1 * image_width)))),
                        min(image_height, max(8, int(round(ty1 * image_height)))),
                    ))
                    sub_x0, sub_y0, sub_x1, sub_y1 = self._estimate_saliency_box(tile_raw)
                    # Only refine if saliency found a meaningfully tighter sub-region (<75% area)
                    if (sub_x1 - sub_x0) * (sub_y1 - sub_y0) < 0.78:
                        g_box = (
                            tx0 + sub_x0 * tw,
                            ty0 + sub_y0 * th,
                            tx0 + sub_x1 * tw,
                            ty0 + sub_y1 * th,
                        )
                        refined_imgs.append(self._crop_normalized(img, g_box))
                        refined_meta.append((k_idx, g_box))
                if refined_imgs:
                    r_batch = np.stack([self._image_to_chw(v) for v in refined_imgs], axis=0)
                    r_embs = self.encode_image(r_batch)
                    r_sims = r_embs @ cand_mat.T
                    r_peaks = r_sims.max(axis=1)
                    for r_i, (k_idx, g_box) in enumerate(refined_meta):
                        r_pk = float(r_peaks[r_i])
                        if r_pk > kept[k_idx]["peakCosine"] + 0.008:
                            lgt = self.temperature * r_sims[r_i]
                            pr = np.exp(lgt - np.max(lgt))
                            pr /= np.sum(pr)
                            sp_idx = int(np.argmax(pr))
                            sp = self.ordered_taxa[sp_idx]
                            m = self._meta(sp)
                            kept[k_idx]["box_tuple"] = g_box
                            kept[k_idx]["box"] = {
                                "x": round(g_box[0], 4), "y": round(g_box[1], 4),
                                "w": round(g_box[2] - g_box[0], 4), "h": round(g_box[3] - g_box[1], 4),
                            }
                            kept[k_idx]["peakCosine"] = r_pk
                            kept[k_idx]["scientificName"] = sp
                            kept[k_idx]["commonNameZH"] = m["commonNameZH"]
                            kept[k_idx]["commonNameEN"] = m["commonNameEN"]
                            kept[k_idx]["family"] = m["family"]
                            kept[k_idx]["familyZH"] = m["familyZH"]
                            kept[k_idx]["protectionLevel"] = m.get("protectionLevel", "LC")
                            kept[k_idx]["protectionZH"] = m.get("protectionZH", "")
                            kept[k_idx]["confidence"] = float(pr[sp_idx])
                            kept[k_idx]["refined"] = True
                            extra_embs_list.append(r_embs[r_i : r_i + 1])
                            extra_peaks_list.append(np.array([r_pk], dtype=np.float32))

            # Re-sort kept detections by updated peakCosine after Stage-2 refinement (BUG-04)
            kept.sort(key=lambda d: -d["peakCosine"])

            # Flip-augment the single strongest view for maximum top-1 fidelity
            best_i = int(np.argmax(peaks))
            use_refined_best = bool(kept and kept[0].get("refined") and kept[0]["peakCosine"] >= float(peaks[best_i]))
            best_box = kept[0]["box_tuple"] if use_refined_best else boxes[best_i]
            best_label = f"{kept[0]['label']}_refined" if use_refined_best else labels[best_i]
            f_view = self._crop_normalized(img, best_box) if use_refined_best else views[best_i]
            f_emb = self.encode_image(np.expand_dims(self._image_to_chw(ImageOps.mirror(f_view)), axis=0))
            f_sim = f_emb @ cand_mat.T
            all_embs = np.concatenate([embs, f_emb] + extra_embs_list, axis=0)
            all_peaks = np.concatenate([peaks, f_sim.max(axis=1)] + extra_peaks_list, axis=0)

            fused = self._fuse_embeddings(all_embs, all_peaks, sharp_scale=40.0)
            sims = (fused @ cand_mat.T)[0]

            clean_dets = [
                {k: v for k, v in d.items() if k not in ("idx", "box_tuple")}
                for d in kept
            ]
            return self._build_result(
                sims=sims, peak_cosine=float(all_peaks.max()),
                image_width=image_width, image_height=image_height,
                presence_gate_bypassed=presence_gate_bypassed,
                min_species_confidence=min_species_confidence,
                min_genus_confidence=min_genus_confidence,
                min_family_confidence=min_family_confidence,
                top_k=top_k, mode="deep", views_evaluated=len(all_peaks),
                used_adaptive_tiles=True, manual_crop_applied=False,
                detected_box=best_box, detected_label=best_label,
                presence_gate_cosine=presence_gate_cosine,
                sharpness=estimate_sharpness(img, best_box),
                detections=clean_dets,
                embedding_vec=fused[0] if return_embedding else None,
                personal_boosted=p_active,
            )

        # 5. Smart mode: 5-view TTA + adaptive tile rescue
        v_cc, cc_box = self._clip_center_crop(img)
        v_lb = self._letterbox_square(img)
        sal_box = self._estimate_saliency_box(img)
        v_sal = self._crop_normalized(img, sal_box)

        views = [v_cc, ImageOps.mirror(v_cc), v_lb, v_sal, ImageOps.mirror(v_sal)]
        boxes = [cc_box, cc_box, (0.0, 0.0, 1.0, 1.0), sal_box, sal_box]
        labels = ["center", "center_flip", "full", "saliency", "saliency_flip"]

        batch = np.stack([self._image_to_chw(v) for v in views], axis=0)
        embs = self.encode_image(batch)
        sims_each = embs @ cand_mat.T
        peaks = sims_each.max(axis=1)

        primary_peak = float(peaks.max())
        p_fused = self._fuse_embeddings(embs, peaks, sharp_scale=35.0)
        p_sims = (p_fused @ cand_mat.T)[0]
        p_logits = self.temperature * p_sims
        p_probs = np.exp(p_logits - np.max(p_logits))
        p_probs /= np.sum(p_probs)
        primary_top1_conf = float(np.max(p_probs))

        used_tiles = False
        if primary_peak < 0.725 and (primary_peak < self.PRESENCE_GATE_COSINE or primary_top1_conf < 0.55):
            used_tiles = True
            tile_defs = [
                ("tile_tl", (0.0, 0.0, 0.58, 0.58)),
                ("tile_tr", (0.42, 0.0, 1.0, 0.58)),
                ("tile_bl", (0.0, 0.42, 0.58, 1.0)),
                ("tile_br", (0.42, 0.42, 1.0, 1.0)),
                ("tile_center_zoom", (0.20, 0.20, 0.80, 0.80)),
            ]
            tile_imgs = [self._crop_normalized(img, b) for _, b in tile_defs]
            t_batch = np.stack([self._image_to_chw(v) for v in tile_imgs], axis=0)
            t_embs = self.encode_image(t_batch)
            t_sims = t_embs @ cand_mat.T
            t_peaks = t_sims.max(axis=1)

            best_ti = int(np.argmax(t_peaks))
            if float(t_peaks[best_ti]) > primary_peak + 0.015:
                win_label, win_box = tile_defs[best_ti]
                f_emb = self.encode_image(np.expand_dims(self._image_to_chw(ImageOps.mirror(tile_imgs[best_ti])), axis=0))
                f_sim = f_emb @ cand_mat.T
                embs = np.concatenate([embs, t_embs, f_emb], axis=0)
                sims_each = np.concatenate([sims_each, t_sims, f_sim], axis=0)
                peaks = np.concatenate([peaks, t_peaks, f_sim.max(axis=1)], axis=0)
                boxes.extend([b for _, b in tile_defs] + [win_box])
                labels.extend([lbl for lbl, _ in tile_defs] + [f"{win_label}_flip"])
            else:
                used_tiles = False

        fused = self._fuse_embeddings(embs, peaks, sharp_scale=35.0)
        sims = (fused @ cand_mat.T)[0]

        best_idx = int(np.argmax(peaks))
        return self._build_result(
            sims=sims, peak_cosine=float(peaks.max()),
            image_width=image_width, image_height=image_height,
            presence_gate_bypassed=presence_gate_bypassed,
            min_species_confidence=min_species_confidence,
            min_genus_confidence=min_genus_confidence,
            min_family_confidence=min_family_confidence,
            top_k=top_k, mode="smart", views_evaluated=len(peaks),
            used_adaptive_tiles=used_tiles, manual_crop_applied=False,
            detected_box=boxes[best_idx], detected_label=labels[best_idx],
            presence_gate_cosine=presence_gate_cosine,
            sharpness=estimate_sharpness(img, boxes[best_idx]),
            embedding_vec=fused[0] if return_embedding else None,
            personal_boosted=p_active,
        )

    # ------------------------------------------------------------------
    # Multi-Frame Burst Consensus & Sharpness Keeper Ranking
    # ------------------------------------------------------------------

    def classify_burst(
        self,
        images: List[Image.Image],
        use_personal_prototypes: bool = True,
        top_k: int = 8,
        return_embedding: bool = True,
    ) -> Dict:
        """
        Fuses up to 8 frames from a rapid shutter burst in a single GPU batch,
        ranking each frame by Laplacian focus sharpness + bird cosine to identify both
        the consensus species and the tack-sharp keeper frame!
        """
        if not images:
            raise ValueError("No images provided for burst consensus")
        rgb_imgs = [self._ensure_rgb(im) for im in images[:8]]
        cand_mat = self._active_matrix(use_personal_prototypes)
        p_active = use_personal_prototypes and self.personal_prototype_count > 0

        tensors = []
        sharp_scores = []
        for im in rgb_imgs:
            v_cc, cc_box = self._clip_center_crop(im)
            v_lb = self._letterbox_square(im)
            tensors.append(self._image_to_chw(v_cc))
            tensors.append(self._image_to_chw(v_lb))
            sharp_scores.append(estimate_sharpness(im, cc_box))

        batch = np.stack(tensors, axis=0)
        embs = self.encode_image(batch)
        sims_all = embs @ cand_mat.T

        frame_embs = []
        frame_peaks = []
        frame_reports = []
        for i, im in enumerate(rgb_imgs):
            pe = embs[2 * i : 2 * i + 2]
            ps = sims_all[2 * i : 2 * i + 2]
            pks = ps.max(axis=1)
            fe = self._fuse_embeddings(pe, pks, sharp_scale=25.0)[0]
            fsim = fe @ cand_mat.T
            lgt = self.temperature * fsim
            pr = np.exp(lgt - np.max(lgt))
            pr /= np.sum(pr)
            top_i = int(np.argmax(pr))
            sp = self.ordered_taxa[top_i]
            m = self._meta(sp)
            frame_embs.append(fe)
            frame_peaks.append(float(pks.max()))
            frame_reports.append({
                "index": i,
                "sharpnessScore": sharp_scores[i],
                "peakCosine": round(float(pks.max()), 4),
                "top1Species": sp,
                "commonNameZH": m["commonNameZH"],
                "confidence": round(float(pr[top_i]), 4),
            })

        peaks_arr = np.array(frame_peaks, dtype=np.float32)
        sharp_arr = np.array(sharp_scores, dtype=np.float32)
        # Weight consensus toward frames that are both sharp and show strong bird presence
        comb = (peaks_arr - peaks_arr.max()) * 30.0 + (sharp_arr / 100.0) * 1.2
        weights = np.exp(comb - comb.max())
        weights /= weights.sum()
        fused = (np.stack(frame_embs, axis=0) * weights[:, None]).sum(axis=0, keepdims=True)
        fused /= np.maximum(np.linalg.norm(fused, axis=-1, keepdims=True), 1e-12)
        sims = (fused @ cand_mat.T)[0]

        best_keeper_idx = int(np.argmax(sharp_arr + peaks_arr * 20.0))
        res = self._build_result(
            sims=sims,
            peak_cosine=float(peaks_arr.max()),
            image_width=rgb_imgs[best_keeper_idx].size[0],
            image_height=rgb_imgs[best_keeper_idx].size[1],
            presence_gate_bypassed=False,
            min_species_confidence=0.45,
            min_genus_confidence=0.30,
            min_family_confidence=0.40,
            top_k=top_k,
            mode="burst_consensus",
            views_evaluated=len(tensors),
            used_adaptive_tiles=False,
            manual_crop_applied=False,
            detected_box=(0.0, 0.0, 1.0, 1.0),
            detected_label=f"burst_{len(rgb_imgs)}f",
            sharpness=sharp_scores[best_keeper_idx],
            embedding_vec=fused[0] if return_embedding else None,
            personal_boosted=p_active,
        )
        res["burstFrames"] = frame_reports
        res["bestKeeperIndex"] = best_keeper_idx
        return res

    # ------------------------------------------------------------------
    # High-Throughput Multi-Image GPU Batch Classifier
    # ------------------------------------------------------------------

    def classify_batch_fast(
        self,
        images: List[Image.Image],
        presence_gate_bypassed: bool = False,
        min_species_confidence: float = 0.45,
        min_genus_confidence: float = 0.30,
        min_family_confidence: float = 0.40,
        top_k: int = 5,
        use_personal_prototypes: bool = True,
        return_embedding: bool = False,
    ) -> List[Dict]:
        if not images:
            return []
        rgb_imgs = [self._ensure_rgb(im) for im in images]
        cand_mat = self._active_matrix(use_personal_prototypes)
        p_active = use_personal_prototypes and self.personal_prototype_count > 0

        tensors = []
        cc_boxes = []
        for im in rgb_imgs:
            v_cc, cc_box = self._clip_center_crop(im)
            v_lb = self._letterbox_square(im)
            tensors.append(self._image_to_chw(v_cc))
            tensors.append(self._image_to_chw(v_lb))
            cc_boxes.append(cc_box)

        batch = np.stack(tensors, axis=0)
        embs = self.encode_image(batch)
        sims_all = embs @ cand_mat.T

        results = []
        for i, im in enumerate(rgb_imgs):
            pair_embs = embs[2 * i : 2 * i + 2]
            pair_sims = sims_all[2 * i : 2 * i + 2]
            peaks = pair_sims.max(axis=1)
            fused = self._fuse_embeddings(pair_embs, peaks, sharp_scale=25.0)
            sims = (fused @ cand_mat.T)[0]
            best_v = int(np.argmax(peaks))
            results.append(
                self._build_result(
                    sims=sims,
                    peak_cosine=float(peaks.max()),
                    image_width=im.size[0],
                    image_height=im.size[1],
                    presence_gate_bypassed=presence_gate_bypassed,
                    min_species_confidence=min_species_confidence,
                    min_genus_confidence=min_genus_confidence,
                    min_family_confidence=min_family_confidence,
                    top_k=top_k,
                    mode="fast",
                    views_evaluated=2,
                    used_adaptive_tiles=False,
                    manual_crop_applied=False,
                    detected_box=cc_boxes[i] if best_v == 0 else (0.0, 0.0, 1.0, 1.0),
                    detected_label="center" if best_v == 0 else "full",
                    embedding_vec=fused[0] if return_embedding else None,
                    personal_boosted=p_active,
                )
            )
        return results
