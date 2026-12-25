#!/usr/bin/env python3
"""
Windows/backend/core/db/bird_repo.py

Ornithological observations, extra diagnostics, analysis log, Life List aggregation,
version-cached lookups, fast status summary, and 768D BioCLIP 2 visual embeddings.
"""

import json
import logging
import time
from collections import Counter, defaultdict
from typing import Dict, List, Optional, Tuple

import numpy as np

logger = logging.getLogger(__name__)


class BirdRepoMixin:
    """Repository methods for bird observations, checklist, summary, and 768D embeddings."""

    def insert_bird_observation(
        self,
        obs_id: str,
        asset_id: str,
        sci_name: str,
        zh_name: Optional[str],
        en_name: Optional[str],
        family: Optional[str],
        state: str,
        conf: float,
        logit: float,
        obs_date: float,
        extra: Optional[Dict] = None,
    ) -> None:
        with self.lock, self.conn:
            self.conn.execute("""
                INSERT OR REPLACE INTO bird_observation
                (id, asset_id, scientific_name, common_name_zh, common_name_en, family, state, confidence, logit, observation_date)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
            """, (obs_id, asset_id, sci_name, zh_name, en_name, family, state, conf, logit, obs_date))
            if extra is not None:
                self.conn.execute("""
                    INSERT OR REPLACE INTO bird_observation_extra
                    (obs_id, notes, crop_json, inference_mode, peak_cosine, confidence_tier, order_name, family_zh)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?);
                """, (
                    obs_id,
                    extra.get("notes") or "",
                    json.dumps(extra["crop"]) if extra.get("crop") else None,
                    extra.get("inferenceMode"),
                    extra.get("peakCosine"),
                    extra.get("confidenceTier"),
                    extra.get("order"),
                    extra.get("familyZH"),
                ))
        self._bump("bird")

    def delete_bird_observation(self, obs_id: Optional[str] = None, asset_id: Optional[str] = None) -> None:
        now = time.time()
        with self.lock, self.conn:
            if obs_id:
                row = self.conn.execute("SELECT asset_id FROM bird_observation WHERE id = ?;", (obs_id,)).fetchone()
                self.conn.execute("DELETE FROM bird_observation_extra WHERE obs_id = ?;", (obs_id,))
                self.conn.execute("DELETE FROM bird_observation WHERE id = ?;", (obs_id,))
                if row:
                    aid = row["asset_id"]
                    rem = self.conn.execute(
                        "SELECT 1 FROM bird_observation WHERE asset_id = ? AND id LIKE '%:confirmed' LIMIT 1;",
                        (aid,),
                    ).fetchone()
                    if rem is None:
                        self.conn.execute(
                            "UPDATE bird_embedding SET confirmed = 0, updated_date = ? WHERE asset_id = ?;",
                            (now, aid),
                        )
            elif asset_id:
                ids = [r["id"] for r in self.conn.execute("SELECT id FROM bird_observation WHERE asset_id = ?;", (asset_id,))]
                for oid in ids:
                    self.conn.execute("DELETE FROM bird_observation_extra WHERE obs_id = ?;", (oid,))
                self.conn.execute("DELETE FROM bird_observation WHERE asset_id = ?;", (asset_id,))
                self.conn.execute(
                    "UPDATE bird_embedding SET confirmed = 0, updated_date = ? WHERE asset_id = ?;",
                    (now, asset_id),
                )
        self._bump("bird")

    def clear_bird_embedding_confirmed(self, asset_id: str) -> None:
        """Unmarks a bird embedding's confirmed flag so dismissed/deleted observations never poison prototypes."""
        with self.lock, self.conn:
            self.conn.execute(
                "UPDATE bird_embedding SET confirmed = 0, updated_date = ? WHERE asset_id = ?;",
                (time.time(), asset_id),
            )
        self._bump("bird")

    def log_bird_analysis(self, asset_id: str, state: str, when: float) -> None:
        with self.lock, self.conn:
            self.conn.execute(
                "INSERT OR REPLACE INTO bird_analysis_log (asset_id, state, analyzed_date) VALUES (?, ?, ?);",
                (asset_id, state, when),
            )

    def analyzed_bird_assets(self) -> set:
        with self.lock:
            rows = self.conn.execute("SELECT asset_id FROM bird_analysis_log;").fetchall()
        return {r["asset_id"] for r in rows}

    def get_bird_observations(self) -> Dict[str, Dict]:
        """
        Version-cached latest observation per asset.
        Deterministic ORDER BY observation_date ASC so newer overrides older, while ':confirmed' always wins over ':auto'.
        Callers MUST NOT mutate returned nested dicts.
        """
        with self.lock:
            ver = self._versions["bird"]
            cached = self._read_caches.get("bird_obs")
            if cached is not None and cached[0] == ver:
                return cached[1]
            rows = self.conn.execute("""
                SELECT o.*, e.notes, e.crop_json, e.inference_mode, e.peak_cosine,
                       e.confidence_tier, e.order_name, e.family_zh
                FROM bird_observation o
                LEFT JOIN bird_observation_extra e ON e.obs_id = o.id
                ORDER BY o.observation_date ASC, o.id ASC;
            """).fetchall()

        by_asset: Dict[str, Dict] = {}
        for row in rows:
            confirmed = row["id"].endswith(":confirmed")
            current = by_asset.get(row["asset_id"])
            if current and current["confirmed"] and not confirmed:
                continue
            crop_val = None
            if row["crop_json"]:
                try:
                    crop_val = json.loads(row["crop_json"])
                except Exception as exc:
                    logger.warning("Malformed bird_observation_extra.crop_json for %s: %s", row["id"], exc)
            by_asset[row["asset_id"]] = {
                "id": row["id"],
                "scientificName": row["scientific_name"],
                "commonNameZH": row["common_name_zh"],
                "commonNameEN": row["common_name_en"],
                "family": row["family"],
                "familyZH": row["family_zh"],
                "order": row["order_name"],
                "state": row["state"],
                "confidence": row["confidence"],
                "logit": row["logit"],
                "confirmed": confirmed,
                "observationDate": row["observation_date"],
                "notes": row["notes"] or "",
                "crop": crop_val,
                "inferenceMode": row["inference_mode"],
                "peakCosine": row["peak_cosine"],
                "confidenceTier": row["confidence_tier"],
            }

        with self.lock:
            if self._versions["bird"] == ver:
                self._read_caches["bird_obs"] = (ver, by_asset)
        return by_asset

    def get_bird_summary(self) -> Dict:
        """
        Version-cached lightweight ornithological summary for /api/status (<0.05ms hot read).
        Matches get_bird_checklist() counts without running correlated resource subqueries.
        """
        with self.lock:
            ver = self._versions["bird"]
            cached = self._read_caches.get("bird_summary")
            if cached is not None and cached[0] == ver:
                return dict(cached[1])

        obs_map = self.get_bird_observations()
        confirmed = 0
        species_set = set()
        for o in obs_map.values():
            if o["confirmed"]:
                confirmed += 1
            sci = o.get("scientificName") or ""
            if sci and not sci.endswith("sp.") and sci != "Aves indet.":
                species_set.add(sci)
        summary = {
            "totalObservations": len(obs_map),
            "confirmedObservations": confirmed,
            "uniqueSpecies": len(species_set),
        }
        with self.lock:
            if self._versions["bird"] == ver:
                self._read_caches["bird_summary"] = (ver, summary)
        return dict(summary)

    def _primary_resource_map_locked(self, asset_ids: List[str]) -> Dict[str, str]:
        """Batch-resolves best display resource_id per asset without correlated per-row subqueries."""
        if not asset_ids:
            return {}
        prio = {"primaryOriginal": 0, "birdSource": 1, "rawComponent": 2}
        best: Dict[str, Tuple[int, str]] = {}
        # Chunk to stay well under SQLite's parameter limit (999)
        for i in range(0, len(asset_ids), 450):
            chunk = asset_ids[i : i + 450]
            placeholders = ",".join("?" for _ in chunk)
            rows = self.conn.execute(
                f"""
                SELECT asset_id, id, role FROM resource_record
                WHERE asset_id IN ({placeholders})
                  AND role IN ('primaryOriginal', 'birdSource', 'rawComponent');
                """,
                chunk,
            ).fetchall()
            for r in rows:
                aid = r["asset_id"]
                rank = prio.get(r["role"], 9)
                cur = best.get(aid)
                if cur is None or rank < cur[0]:
                    best[aid] = (rank, r["id"])
        return {aid: rid for aid, (_, rid) in best.items()}

    def list_bird_observations(
        self,
        limit: int = 500,
        species: Optional[str] = None,
        family: Optional[str] = None,
        confirmed_only: bool = False,
        search: Optional[str] = None,
    ) -> List[Dict]:
        """Deduplicated observations (confirmed wins per asset), joined with image resource & extra notes."""
        with self.lock:
            rows = self.conn.execute("""
                SELECT o.*, e.notes, e.crop_json, e.inference_mode, e.peak_cosine,
                       e.confidence_tier, e.order_name, e.family_zh,
                       a.display_title AS filename
                FROM bird_observation o
                LEFT JOIN bird_observation_extra e ON e.obs_id = o.id
                LEFT JOIN asset_record a ON a.id = o.asset_id
                ORDER BY o.observation_date DESC, o.id DESC;
            """).fetchall()
            all_aids = list({r["asset_id"] for r in rows})
            res_map = self._primary_resource_map_locked(all_aids)

        # Deduplicate per asset (confirmed wins over auto) while keeping latest order
        by_asset: Dict[str, Dict] = {}
        order_ids: List[str] = []
        for r in rows:
            aid = r["asset_id"]
            confirmed = r["id"].endswith(":confirmed")
            crop_val = None
            if r["crop_json"]:
                try:
                    crop_val = json.loads(r["crop_json"])
                except Exception as exc:
                    logger.warning("Malformed bird_observation_extra.crop_json for %s: %s", r["id"], exc)
            item = {
                "id": r["id"],
                "assetId": aid,
                "filename": r["filename"],
                "scientificName": r["scientific_name"],
                "commonNameZH": r["common_name_zh"],
                "commonNameEN": r["common_name_en"],
                "family": r["family"],
                "familyZH": r["family_zh"],
                "order": r["order_name"],
                "state": r["state"],
                "confidence": r["confidence"],
                "logit": r["logit"],
                "observationDate": r["observation_date"],
                "confirmed": confirmed,
                "resourceId": res_map.get(aid),
                "notes": r["notes"] or "",
                "crop": crop_val,
                "inferenceMode": r["inference_mode"],
                "peakCosine": r["peak_cosine"],
                "confidenceTier": r["confidence_tier"],
            }
            existing = by_asset.get(aid)
            if existing is None:
                by_asset[aid] = item
                order_ids.append(aid)
            elif confirmed and not existing["confirmed"]:
                by_asset[aid] = item

        ql = (search or "").strip().lower()
        sp_l = (species or "").strip().lower()
        fam_l = (family or "").strip().lower()
        out = []
        for aid in order_ids:
            o = by_asset[aid]
            if confirmed_only and not o["confirmed"]:
                continue
            if sp_l and (o["scientificName"] or "").lower() != sp_l:
                continue
            if fam_l and (o["family"] or "").lower() != fam_l and (o["familyZH"] or "").lower() != fam_l:
                continue
            if ql:
                hay = " ".join(filter(None, [
                    o["scientificName"], o["commonNameZH"], o["commonNameEN"],
                    o["family"], o["familyZH"], o["notes"], o["filename"],
                ])).lower()
                if ql not in hay:
                    continue
            out.append(o)
            if len(out) >= limit:
                break
        return out

    def get_bird_checklist(self, taxonomy_by_sci: Optional[Dict[str, Dict]] = None) -> Dict:
        """Aggregates an ornithological Life List across all bird observations."""
        obs = self.list_bird_observations(limit=50000)
        by_species: Dict[str, Dict] = {}
        families: Counter = Counter()
        confirmed_total = 0

        for o in obs:
            sci = o["scientificName"]
            if not sci or sci.endswith("sp.") or sci == "Aves indet.":
                continue
            if o["confirmed"]:
                confirmed_total += 1
            tax = (taxonomy_by_sci or {}).get(sci, {})
            fam = o.get("family") or tax.get("family") or "Aves"
            fam_zh = o.get("familyZH") or tax.get("familyZH") or "鸟纲"
            zh = o.get("commonNameZH") or tax.get("commonNameZH") or sci
            en = o.get("commonNameEN") or tax.get("commonNameEN") or sci
            order = o.get("order") or tax.get("order") or ""
            order_zh = tax.get("orderZH") or ""

            entry = by_species.get(sci)
            if entry is None:
                entry = {
                    "scientificName": sci,
                    "commonNameZH": zh,
                    "commonNameEN": en,
                    "family": fam,
                    "familyZH": fam_zh,
                    "order": order,
                    "orderZH": order_zh,
                    "count": 0,
                    "confirmedCount": 0,
                    "maxConfidence": 0.0,
                    "firstSeen": o["observationDate"],
                    "lastSeen": o["observationDate"],
                    "sampleResourceId": o["resourceId"],
                    "sampleAssetId": o["assetId"],
                }
                by_species[sci] = entry
            entry["count"] += 1
            if o["confirmed"]:
                entry["confirmedCount"] += 1
            if o["confidence"] > entry["maxConfidence"]:
                entry["maxConfidence"] = o["confidence"]
                if o["resourceId"]:
                    entry["sampleResourceId"] = o["resourceId"]
                    entry["sampleAssetId"] = o["assetId"]
            if o["observationDate"]:
                if not entry["firstSeen"] or o["observationDate"] < entry["firstSeen"]:
                    entry["firstSeen"] = o["observationDate"]
                if not entry["lastSeen"] or o["observationDate"] > entry["lastSeen"]:
                    entry["lastSeen"] = o["observationDate"]
            families[(fam, fam_zh)] += 1

        species_list = sorted(by_species.values(), key=lambda x: (-x["count"], -x["maxConfidence"], x["scientificName"]))
        family_breakdown = [
            {
                "family": f,
                "familyZH": fzh,
                "sightings": cnt,
                "speciesCount": sum(1 for s in species_list if s["family"] == f),
            }
            for (f, fzh), cnt in families.most_common()
        ]
        return {
            "totalObservations": len(obs),
            "confirmedObservations": confirmed_total,
            "uniqueSpecies": len(species_list),
            "uniqueFamilies": len(family_breakdown),
            "species": species_list,
            "families": family_breakdown,
        }

    # ------------------------------------------------------------------
    # BioCLIP 2 Visual Embeddings (Similar Bird Search + Few-Shot Prototypes)
    # ------------------------------------------------------------------

    def upsert_bird_embedding(
        self,
        asset_id: str,
        vec: np.ndarray,
        scientific_name: Optional[str] = None,
        confirmed: Optional[bool] = None,
    ) -> None:
        blob = np.ascontiguousarray(vec, dtype=np.float32).tobytes()
        now = time.time()
        with self.lock, self.conn:
            existing = self.conn.execute(
                "SELECT scientific_name, confirmed FROM bird_embedding WHERE asset_id = ?;",
                (asset_id,),
            ).fetchone()
            keep_sci = scientific_name if scientific_name is not None else (existing["scientific_name"] if existing else None)
            keep_conf = int(confirmed) if confirmed is not None else (int(existing["confirmed"]) if existing else 0)
            self.conn.execute(
                "INSERT OR REPLACE INTO bird_embedding (asset_id, embedding, scientific_name, confirmed, updated_date) VALUES (?, ?, ?, ?, ?);",
                (asset_id, blob, keep_sci, keep_conf, now),
            )
        self._bump("bird")

    def mark_bird_embedding_confirmed(self, asset_id: str, scientific_name: str) -> None:
        with self.lock, self.conn:
            self.conn.execute(
                "UPDATE bird_embedding SET scientific_name = ?, confirmed = 1, updated_date = ? WHERE asset_id = ?;",
                (scientific_name, time.time(), asset_id),
            )
        self._bump("bird")

    def has_bird_embedding(self, asset_id: str) -> bool:
        with self.lock:
            return self.conn.execute(
                "SELECT 1 FROM bird_embedding WHERE asset_id = ? LIMIT 1;",
                (asset_id,),
            ).fetchone() is not None

    def get_confirmed_species_embeddings(self) -> Dict[str, List[np.ndarray]]:
        with self.lock:
            rows = self.conn.execute(
                "SELECT scientific_name, embedding FROM bird_embedding WHERE confirmed = 1 AND scientific_name IS NOT NULL;"
            ).fetchall()
        grouped: Dict[str, List[np.ndarray]] = defaultdict(list)
        for r in rows:
            vec = np.frombuffer(r["embedding"], dtype=np.float32)
            if vec.shape == (768,):
                grouped[r["scientific_name"]].append(vec.copy())
        return grouped

    def _get_embedding_index(self) -> Tuple[Dict[str, int], List[Dict], Optional[np.ndarray]]:
        """Version-cached (index_by_asset_id, meta_rows, Nx768 matrix) for sub-5ms similarity search."""
        with self.lock:
            cache_ver = (self._versions["bird"], self._versions["payload"])
            cached = self._read_caches.get("bird_embeddings")
            if cached is not None and cached[0] == cache_ver:
                return cached[1]
            rows = self.conn.execute("""
                SELECT e.asset_id, e.embedding, e.scientific_name, e.confirmed,
                       a.display_title AS filename
                FROM bird_embedding e
                LEFT JOIN asset_record a ON a.id = e.asset_id;
            """).fetchall()
            aids = [r["asset_id"] for r in rows]
            res_map = self._primary_resource_map_locked(aids)

        idx_map: Dict[str, int] = {}
        meta_list: List[Dict] = []
        vecs: List[np.ndarray] = []
        for r in rows:
            v = np.frombuffer(r["embedding"], dtype=np.float32)
            if v.shape != (768,):
                continue
            aid = r["asset_id"]
            idx_map[aid] = len(meta_list)
            meta_list.append({
                "assetId": aid,
                "resourceId": res_map.get(aid),
                "filename": r["filename"],
                "scientificName": r["scientific_name"],
                "confirmed": bool(r["confirmed"]),
            })
            vecs.append(v.copy())

        mat = np.stack(vecs, axis=0) if vecs else None
        payload = (idx_map, meta_list, mat)
        with self.lock:
            if (self._versions["bird"], self._versions["payload"]) == cache_ver:
                self._read_caches["bird_embeddings"] = (cache_ver, payload)
        return payload

    def find_similar_birds(self, asset_id: str, limit: int = 12) -> List[Dict]:
        idx_map, meta_list, mat = self._get_embedding_index()
        if mat is None or len(meta_list) < 2:
            return []
        target_idx = idx_map.get(asset_id)
        if target_idx is None:
            return []
        target_vec = mat[target_idx]
        sims = mat @ target_vec
        # Exclude target itself from top results
        sims = sims.copy()
        sims[target_idx] = -2.0
        order = np.argsort(sims)[::-1][:limit]
        out = []
        for i in order:
            idx = int(i)
            if idx == target_idx:
                continue
            m = meta_list[idx]
            out.append({
                "assetId": m["assetId"],
                "resourceId": m["resourceId"],
                "filename": m["filename"],
                "scientificName": m["scientificName"],
                "confirmed": m["confirmed"],
                "similarity": round(float(sims[idx]), 4),
            })
        return out
