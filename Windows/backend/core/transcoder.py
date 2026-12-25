#!/usr/bin/env python3
"""
Windows/backend/core/transcoder.py

Real local FFmpeg hardware-accelerated media transcoder for LocalShelf Windows.
Supports:
  * Hardware encoder auto-detection with real 1-frame smoke probe (NVENC, Intel QSV, AMD AMF)
    and automatic CPU fallback (libx264, libx265, libsvtav1, flac).
  * Strict ADR-001 safety: NEVER writes into registered read-only library roots.
    All outputs go to a dedicated export directory (%LOCALAPPDATA%\\LocalShelfCatalog\\exports
    or a user-selected directory outside library roots).
  * Live progress %, FPS, speed, ETA, output size, and space savings via ffmpeg `-progress pipe:1`.
  * Job queue persistence in SQLite with clean cancellation.
"""

import os
import re
import time
import uuid
import queue
import threading
import subprocess
from typing import Dict, List, Optional

from core.library_scanner import find_ffmpeg_tool, probe_media_file, fmt_duration, SUBPROCESS_FLAGS


class HardwareTranscoder:
    def __init__(self, db, catalog_dir: str):
        self.db = db
        self.catalog_dir = catalog_dir
        self.default_export_dir = os.path.join(catalog_dir, "exports")
        os.makedirs(self.default_export_dir, exist_ok=True)
        self.ffmpeg = find_ffmpeg_tool("ffmpeg")
        self.ffprobe = find_ffmpeg_tool("ffprobe")
        self.lock = threading.RLock()
        self._jobs: Dict[str, Dict] = {}
        self._active_proc: Optional[subprocess.Popen] = None
        self._active_job_id: Optional[str] = None
        self._active_tmp_out: Optional[str] = None
        self._cancel_ids: set = set()
        self._shutdown_event = threading.Event()
        self._queue: queue.Queue = queue.Queue()

        # Load persisted history (mark any stale 'transcoding'/'queued' from previous crash as cancelled)
        for j in self.db.list_transcode_jobs(limit=50):
            if j["status"] in ("transcoding", "queued"):
                j["status"] = "cancelled"
                j["error"] = "Interrupted when engine restarted"
                self.db.upsert_transcode_job(j)
            self._jobs[j["id"]] = j

        # Probe real hardware encoders asynchronously at startup so server boot stays fast
        self.hw_caps = {
            "ffmpegAvailable": bool(self.ffmpeg),
            "ffprobeAvailable": bool(self.ffprobe),
            "ffmpegPath": self.ffmpeg,
            "h264Encoder": "libx264",
            "hevcEncoder": "libx265",
            "av1Encoder": "libsvtav1",
            "gpuBackend": "CPU",
            "probed": False,
        }
        if self.ffmpeg:
            threading.Thread(target=self._probe_hw_encoders, daemon=True, name="ffmpeg-hw-probe").start()
        threading.Thread(target=self._worker, daemon=True, name="transcode-worker").start()

    def _test_encoder(self, encoder: str) -> bool:
        if not self.ffmpeg:
            return False
        try:
            proc = subprocess.run(
                [
                    self.ffmpeg, "-hide_banner", "-loglevel", "error",
                    "-f", "lavfi", "-i", "color=c=black:s=256x256:d=0.1:r=24",
                    "-frames:v", "1", "-c:v", encoder, "-f", "null", "-",
                ],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=8,
                creationflags=SUBPROCESS_FLAGS,
            )
            return proc.returncode == 0
        except Exception:
            return False

    def _probe_hw_encoders(self):
        h264 = "libx264"
        hevc = "libx265"
        av1 = "libsvtav1"
        backend = "CPU"

        for enc, label in (("h264_nvenc", "NVIDIA NVENC"), ("h264_qsv", "Intel QSV"), ("h264_amf", "AMD AMF")):
            if self._test_encoder(enc):
                h264 = enc
                backend = label
                break
        for enc, label in (("hevc_nvenc", "NVIDIA NVENC"), ("hevc_qsv", "Intel QSV"), ("hevc_amf", "AMD AMF")):
            if self._test_encoder(enc):
                hevc = enc
                if backend == "CPU":
                    backend = label
                break
        for enc in ("av1_nvenc", "av1_qsv", "av1_amf", "libsvtav1"):
            if self._test_encoder(enc):
                av1 = enc
                break

        with self.lock:
            self.hw_caps.update({
                "h264Encoder": h264,
                "hevcEncoder": hevc,
                "av1Encoder": av1,
                "gpuBackend": backend,
                "probed": True,
            })

    def get_capabilities(self) -> Dict:
        with self.lock:
            return {**self.hw_caps, "exportDir": self.default_export_dir}

    def get_presets(self) -> List[Dict]:
        caps = self.get_capabilities()
        h264 = caps["h264Encoder"]
        hevc = caps["hevcEncoder"]
        av1 = caps["av1Encoder"]
        gpu = caps["gpuBackend"]
        return [
            {
                "id": "p_remux_mp4",
                "name": "Direct Stream Remux (MKV -> MP4)",
                "description": "Zero-loss container remux for instant browser/Apple/Windows playback (audio auto-transcoded to AAC only if needed).",
                "codec": "Stream Copy + AAC",
                "container": "mp4",
                "bitrate": "Original",
                "savings": "Instant (0% Video Loss)",
                "accel": "I/O Zero Copy",
            },
            {
                "id": "p_1080p_hevc",
                "name": f"4K / HD -> 1080p HEVC ({hevc})",
                "description": "High-efficiency 1080p H.265/HEVC MP4 archive with faststart streaming metadata.",
                "codec": f"H.265 ({hevc})",
                "container": "mp4",
                "bitrate": "~6-8 Mbps VBR",
                "savings": "60-75% Space Reduction",
                "accel": gpu if "lib" not in hevc else "CPU Multi-Thread",
            },
            {
                "id": "p_mobile_h264",
                "name": f"Universal Web & Mobile H.264 ({h264})",
                "description": "Maximum compatibility 1080p H.264 High@L4.1 MP4 + AAC stereo for browser, iPad, and phones.",
                "codec": f"H.264 ({h264})",
                "container": "mp4",
                "bitrate": "~4.5-6 Mbps VBR",
                "savings": "Universal Playback",
                "accel": gpu if "lib" not in h264 else "CPU Multi-Thread",
            },
            {
                "id": "p_audio_flac",
                "name": "Extract Lossless Audio Track (FLAC)",
                "description": "Extracts the primary soundtrack to lossless FLAC for the Vinyl & Music Studio.",
                "codec": "FLAC Lossless",
                "container": "flac",
                "bitrate": "Lossless",
                "savings": "Audio Only",
                "accel": "CPU Multi-Thread",
            },
            {
                "id": "p_av1_archive",
                "name": f"Compact Archive ({av1})",
                "description": "Ultra-dense modern AV1 MP4 archive for long-term storage.",
                "codec": f"AV1 ({av1})",
                "container": "mp4",
                "bitrate": "~3-4 Mbps VBR",
                "savings": "75-85% Space Reduction",
                "accel": gpu if "lib" not in av1 else "CPU SVT-AV1",
            },
        ]

    def _validate_output_dir(self, out_dir: Optional[str], source_path: Optional[str] = None) -> str:
        raw_target = os.path.abspath(out_dir) if out_dir else self.default_export_dir
        target_real = os.path.realpath(raw_target)
        target_norm = os.path.normcase(target_real).rstrip("\\/")
        target_prefix = target_norm + os.sep
        exports_real = os.path.normcase(os.path.realpath(self.default_export_dir)).rstrip("\\/")

        for r in self.db.list_roots():
            root_norm = os.path.normcase(os.path.realpath(r["path"])).rstrip("\\/")
            if target_norm == root_norm or target_prefix.startswith(root_norm + os.sep):
                raise ValueError(
                    f"ADR-001 Read-Only Protection: cannot write transcoded exports inside source library folder ({r['path']})."
                )

        if source_path:
            src_dir_norm = os.path.normcase(os.path.realpath(os.path.dirname(source_path))).rstrip("\\/")
            in_exports = target_norm == exports_real or target_prefix.startswith(exports_real + os.sep)
            if not in_exports and (target_norm == src_dir_norm or target_prefix.startswith(src_dir_norm + os.sep)):
                raise ValueError(
                    "ADR-001 Read-Only Protection: cannot write transcoded exports into the source media directory."
                )

        os.makedirs(target_real, exist_ok=True)
        return target_real

    def enqueue_job(
        self,
        source_path: str,
        preset_id: str,
        title: Optional[str] = None,
        asset_id: Optional[str] = None,
        resource_id: Optional[str] = None,
        output_dir: Optional[str] = None,
    ) -> Dict:
        if not self.ffmpeg:
            raise RuntimeError("FFmpeg is not installed or not found on PATH.")
        source_path = os.path.abspath(source_path)
        if not os.path.isfile(source_path):
            raise FileNotFoundError(f"Source media file not found: {source_path}")

        presets = {p["id"]: p for p in self.get_presets()}
        preset = presets.get(preset_id)
        if not preset:
            raise ValueError(f"Unknown preset: {preset_id}")

        safe_dir = self._validate_output_dir(output_dir, source_path=source_path)
        base_stem = os.path.splitext(os.path.basename(source_path))[0]
        clean_stem = re.sub(r'[<>:"/\\|?*]+', "_", base_stem)[:80]
        suffix_tag = preset_id.replace("p_", "")
        ext = preset["container"]

        job_id = f"job_{uuid.uuid4().hex[:12]}"
        with self.lock:
            reserved = {os.path.normcase(j.get("outputPath") or "") for j in self._jobs.values()}
            out_path = os.path.join(safe_dir, f"{clean_stem}_{suffix_tag}.{ext}")
            counter = 1
            while os.path.exists(out_path) or os.path.normcase(out_path) in reserved:
                out_path = os.path.join(safe_dir, f"{clean_stem}_{suffix_tag}_{counter}.{ext}")
                counter += 1

            job = {
                "id": job_id,
                "assetId": asset_id,
                "resourceId": resource_id,
                "title": title or os.path.basename(source_path),
                "sourcePath": source_path,
                "outputPath": out_path,
                "presetId": preset_id,
                "presetName": preset["name"],
                "status": "queued",
                "progress": 0.0,
                "fps": 0.0,
                "speed": "",
                "eta": "Queued",
                "sourceBytes": os.path.getsize(source_path),
                "outputBytes": 0,
                "error": None,
                "createdDate": time.time(),
                "finishedDate": None,
            }
            self._jobs[job_id] = job
            self.db.upsert_transcode_job(job)
        self._queue.put(job_id)
        return dict(job)

    def list_jobs(self) -> List[Dict]:
        with self.lock:
            return sorted([dict(j) for j in self._jobs.values()], key=lambda x: -(x.get("createdDate") or 0))

    def cancel_job(self, job_id: str) -> Optional[Dict]:
        with self.lock:
            job = self._jobs.get(job_id)
            if not job:
                return None
            self._cancel_ids.add(job_id)
            if self._active_job_id == job_id and self._active_proc is not None:
                try:
                    self._active_proc.terminate()
                except Exception:
                    pass
            if job["status"] == "queued":
                job["status"] = "cancelled"
                job["eta"] = "Cancelled"
                job["finishedDate"] = time.time()
                self.db.upsert_transcode_job(job)
            return dict(job)

    def remove_job(self, job_id: str) -> bool:
        with self.lock:
            job = self._jobs.get(job_id)
            if not job:
                return False
            if job["status"] == "transcoding":
                raise RuntimeError("Cannot delete a running job; cancel it first.")
            self._jobs.pop(job_id, None)
            self.db.delete_transcode_job(job_id)
            return True

    def shutdown(self) -> None:
        """Gracefully stops any running FFmpeg process and cleans up partial output files."""
        self._shutdown_event.set()
        proc = None
        tmp_out = None
        with self.lock:
            if self._active_job_id:
                self._cancel_ids.add(self._active_job_id)
            proc = self._active_proc
            tmp_out = self._active_tmp_out
        try:
            self._queue.put_nowait(None)
        except Exception:
            pass
        if proc is not None:
            try:
                proc.terminate()
                proc.wait(timeout=1.5)
            except Exception:
                try:
                    proc.kill()
                    proc.wait(timeout=1.0)
                except Exception:
                    pass
        if tmp_out and os.path.exists(tmp_out):
            try:
                os.remove(tmp_out)
            except OSError:
                pass

    def _build_ffmpeg_args(self, source_path: str, output_path: str, preset_id: str, probe: Optional[Dict]) -> List[str]:
        caps = self.get_capabilities()
        cmd = [self.ffmpeg, "-hide_banner", "-y", "-i", source_path, "-progress", "pipe:1", "-nostats"]

        has_audio = bool(probe and probe.get("audio"))
        audio_codec = (probe["audio"][0].get("codec") or "").lower() if has_audio else ""

        if preset_id == "p_remux_mp4":
            # Direct video copy; copy audio if MP4-safe (aac/mp3/ac3/eac3), else transcode audio to high-bitrate AAC
            a_args = ["-c:a", "copy"] if audio_codec in ("aac", "mp3", "ac3", "eac3") else ["-c:a", "aac", "-b:a", "256k"]
            cmd += ["-map", "0:v:0?", "-map", "0:a:0?", "-c:v", "copy", *a_args, "-movflags", "+faststart", output_path]
        elif preset_id == "p_1080p_hevc":
            enc = caps["hevcEncoder"]
            vf = "scale='min(1920,iw)':-2"
            if enc == "hevc_nvenc":
                v_args = ["-c:v", "hevc_nvenc", "-preset", "p4", "-cq", "24", "-b:v", "0", "-pix_fmt", "yuv420p"]
            elif enc == "hevc_qsv":
                v_args = ["-c:v", "hevc_qsv", "-global_quality", "24", "-pix_fmt", "nv12"]
            elif enc == "hevc_amf":
                v_args = ["-c:v", "hevc_amf", "-quality", "balanced", "-qp_i", "24", "-qp_p", "24"]
            else:
                v_args = ["-c:v", "libx265", "-preset", "medium", "-crf", "23", "-pix_fmt", "yuv420p"]
            cmd += ["-map", "0:v:0", "-map", "0:a:0?", "-vf", vf, *v_args, "-c:a", "aac", "-b:a", "192k",
                    "-tag:v", "hvc1", "-movflags", "+faststart", output_path]
        elif preset_id == "p_mobile_h264":
            enc = caps["h264Encoder"]
            vf = "scale='min(1920,iw)':-2"
            if enc == "h264_nvenc":
                v_args = ["-c:v", "h264_nvenc", "-preset", "p4", "-cq", "23", "-b:v", "0", "-pix_fmt", "yuv420p"]
            elif enc == "h264_qsv":
                v_args = ["-c:v", "h264_qsv", "-global_quality", "23", "-pix_fmt", "nv12"]
            elif enc == "h264_amf":
                v_args = ["-c:v", "h264_amf", "-quality", "balanced"]
            else:
                v_args = ["-c:v", "libx264", "-preset", "fast", "-crf", "22", "-pix_fmt", "yuv420p"]
            cmd += ["-map", "0:v:0", "-map", "0:a:0?", "-vf", vf, *v_args, "-c:a", "aac", "-ac", "2", "-b:a", "160k",
                    "-movflags", "+faststart", output_path]
        elif preset_id == "p_audio_flac":
            cmd += ["-vn", "-map", "0:a:0", "-c:a", "flac", "-compression_level", "5", output_path]
        elif preset_id == "p_av1_archive":
            enc = caps["av1Encoder"]
            vf = "scale='min(1920,iw)':-2"
            if enc == "av1_nvenc":
                v_args = ["-c:v", "av1_nvenc", "-preset", "p4", "-cq", "28", "-b:v", "0"]
            elif enc == "av1_qsv":
                v_args = ["-c:v", "av1_qsv", "-global_quality", "28"]
            elif enc == "av1_amf":
                v_args = ["-c:v", "av1_amf", "-quality", "balanced"]
            else:
                v_args = ["-c:v", "libsvtav1", "-preset", "8", "-crf", "32", "-pix_fmt", "yuv420p"]
            cmd += ["-map", "0:v:0", "-map", "0:a:0?", "-vf", vf, *v_args, "-c:a", "aac", "-b:a", "160k",
                    "-movflags", "+faststart", output_path]
        else:
            raise ValueError(f"Unsupported preset: {preset_id}")
        return cmd

    def _worker(self):
        while not self._shutdown_event.is_set():
            job_id = self._queue.get()
            if job_id is None or self._shutdown_event.is_set():
                break
            with self.lock:
                job = self._jobs.get(job_id)
                if not job or job_id in self._cancel_ids or job["status"] != "queued":
                    continue
                job["status"] = "transcoding"
                job["eta"] = "Probing…"
                self._active_job_id = job_id
                self.db.upsert_transcode_job(job)

            tmp_out = job["outputPath"] + ".part" + os.path.splitext(job["outputPath"])[1]
            with self.lock:
                self._active_tmp_out = tmp_out
            try:
                probe = probe_media_file(job["sourcePath"])
                total_dur = float(probe.get("durationSeconds") or 0.0) if probe else 0.0
                cmd = self._build_ffmpeg_args(job["sourcePath"], tmp_out, job["presetId"], probe)

                # RACE-02: re-check cancellation after probe_media_file() before spawning FFmpeg
                with self.lock:
                    if job_id in self._cancel_ids or self._shutdown_event.is_set():
                        job["status"] = "cancelled"
                        job["eta"] = "Cancelled"
                        job["finishedDate"] = time.time()
                        self.db.upsert_transcode_job(job)
                        continue
                    proc = subprocess.Popen(
                        cmd,
                        stdout=subprocess.PIPE,
                        stderr=subprocess.PIPE,
                        text=True,
                        encoding="utf-8",
                        errors="replace",
                        creationflags=SUBPROCESS_FLAGS,
                    )
                    self._active_proc = proc
                    if job_id in self._cancel_ids or self._shutdown_event.is_set():
                        try:
                            proc.terminate()
                        except Exception:
                            pass

                stderr_lines: List[str] = []
                def _drain_stderr():
                    if proc.stderr:
                        for ln in proc.stderr:
                            if len(stderr_lines) < 40:
                                stderr_lines.append(ln.strip())
                t_err = threading.Thread(target=_drain_stderr, daemon=True)
                t_err.start()

                started = time.time()
                last_persist = started
                cur_fps = 0.0
                cur_speed = ""
                cur_out_sec = 0.0

                if proc.stdout:
                    for raw_line in proc.stdout:
                        line = raw_line.strip()
                        if "=" not in line:
                            continue
                        k, v = line.split("=", 1)
                        if k == "fps":
                            try:
                                cur_fps = float(v)
                            except ValueError:
                                pass
                        elif k == "speed":
                            cur_speed = v.strip()
                        elif k == "out_time_us":
                            try:
                                cur_out_sec = max(0.0, int(v) / 1_000_000.0)
                            except ValueError:
                                pass
                        elif k == "progress":
                            pct = min(99.5, (cur_out_sec / total_dur) * 100.0) if total_dur > 0 else (99.0 if v == "end" else 50.0)
                            eta = "—"
                            if total_dur > 0 and cur_out_sec > 0.2:
                                elapsed = max(0.1, time.time() - started)
                                rate = cur_out_sec / elapsed
                                if rate > 0.01:
                                    eta = fmt_duration(max(0.0, (total_dur - cur_out_sec) / rate))
                            with self.lock:
                                job["progress"] = round(pct, 1)
                                job["fps"] = round(cur_fps, 1)
                                job["speed"] = cur_speed
                                job["eta"] = eta
                                if time.time() - last_persist >= 2.0:
                                    self.db.upsert_transcode_job(job)
                                    last_persist = time.time()

                rc = proc.wait()
                t_err.join(timeout=2)
                cancelled = job_id in self._cancel_ids
                if cancelled:
                    if os.path.exists(tmp_out):
                        try:
                            os.remove(tmp_out)
                        except OSError:
                            pass
                    with self.lock:
                        job["status"] = "cancelled"
                        job["eta"] = "Cancelled"
                        job["finishedDate"] = time.time()
                        self.db.upsert_transcode_job(job)
                elif rc == 0 and os.path.isfile(tmp_out):
                    os.replace(tmp_out, job["outputPath"])
                    out_size = os.path.getsize(job["outputPath"])
                    with self.lock:
                        job["status"] = "completed"
                        job["progress"] = 100.0
                        job["eta"] = "Done"
                        job["outputBytes"] = out_size
                        job["finishedDate"] = time.time()
                        self.db.upsert_transcode_job(job)
                else:
                    if os.path.exists(tmp_out):
                        try:
                            os.remove(tmp_out)
                        except OSError:
                            pass
                    err_msg = " | ".join(stderr_lines[-3:]) or f"FFmpeg exited with code {rc}"
                    with self.lock:
                        job["status"] = "failed"
                        job["eta"] = "Failed"
                        job["error"] = err_msg[:400]
                        job["finishedDate"] = time.time()
                        self.db.upsert_transcode_job(job)
            except Exception as e:
                if os.path.exists(tmp_out):
                    try:
                        os.remove(tmp_out)
                    except OSError:
                        pass
                with self.lock:
                    job["status"] = "failed"
                    job["eta"] = "Failed"
                    job["error"] = str(e)[:400]
                    job["finishedDate"] = time.time()
                    self.db.upsert_transcode_job(job)
            finally:
                with self.lock:
                    self._active_proc = None
                    self._active_job_id = None
                    self._active_tmp_out = None
                    self._cancel_ids.discard(job_id)
