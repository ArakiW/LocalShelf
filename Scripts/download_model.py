#!/usr/bin/env python3
"""
Scripts/download_model.py

Downloads the pre-exported Imageomics BioCLIP 2 (ViT-L/14) ONNX visual encoder
from the LocalShelf GitHub Release and verifies its SHA-256 checksum.

Usage:
    python Scripts/download_model.py
    python Scripts/download_model.py --force
"""

import hashlib
import os
import sys
import urllib.request

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODEL_PATH = os.path.join(REPO_ROOT, "Windows", "backend", "models", "bioclip2_vit_l14.onnx")
MODEL_URL = "https://github.com/ArakiW/LocalShelf/releases/download/v1.4.0/bioclip2_vit_l14.onnx"
EXPECTED_SHA256 = "1af18be7e50c75e8fa83af4790afb3dfac2a0cf8b5252bb8e6d03526c2ab8702"
EXPECTED_BYTES = 1216631201


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    force = "--force" in sys.argv
    os.makedirs(os.path.dirname(MODEL_PATH), exist_ok=True)

    if not force and os.path.isfile(MODEL_PATH) and os.path.getsize(MODEL_PATH) == EXPECTED_BYTES:
        print(f"Verifying existing model at {MODEL_PATH} ...")
        digest = sha256_file(MODEL_PATH)
        if digest.lower() == EXPECTED_SHA256:
            print("BioCLIP 2 ONNX model already present and SHA-256 verified.")
            return 0
        print(f"Checksum mismatch ({digest}), re-downloading...")

    tmp_path = MODEL_PATH + ".part"
    print(f"Downloading BioCLIP 2 ViT-L/14 ONNX (~1.16 GB) from:\n  {MODEL_URL}")
    req = urllib.request.Request(MODEL_URL, headers={"User-Agent": "LocalShelf-Model-Downloader/1.4.0"})
    downloaded = 0
    h = hashlib.sha256()
    try:
        with urllib.request.urlopen(req, timeout=60) as resp, open(tmp_path, "wb") as out:
            total = int(resp.headers.get("Content-Length") or EXPECTED_BYTES)
            while True:
                chunk = resp.read(1 << 20)
                if not chunk:
                    break
                out.write(chunk)
                h.update(chunk)
                downloaded += len(chunk)
                pct = (downloaded / total) * 100.0 if total else 0.0
                print(
                    f"\r  Progress: {downloaded / (1024 * 1024):7.1f} / {total / (1024 * 1024):.1f} MB ({pct:5.1f}%)",
                    end="",
                    flush=True,
                )
        print()
    except Exception as e:
        print(f"\nDownload failed: {e}", file=sys.stderr)
        print("Alternative: export directly from Hugging Face using:", file=sys.stderr)
        print("  python Windows/backend/models/export_onnx.py", file=sys.stderr)
        return 1

    digest = h.hexdigest()
    if digest.lower() != EXPECTED_SHA256:
        os.remove(tmp_path)
        print(f"SHA-256 verification FAILED!\n  expected: {EXPECTED_SHA256}\n  actual:   {digest}", file=sys.stderr)
        return 1

    os.replace(tmp_path, MODEL_PATH)
    print(f"Saved & verified: {MODEL_PATH}")
    print(f"SHA-256: {digest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
