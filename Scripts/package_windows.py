"""Builds the LocalShelf Windows installer.

Steps:
  1. Bundled Python runtime (Windows/build/python), built by build_python_runtime.py if missing.
  2. Frontend (vite build).
  3. NSIS installer via electron-builder.
  4. SHA256SUMS.txt and PACKAGE_MANIFEST.json in Dist/windows.

Usage: python Scripts/package_windows.py [--rebuild-python]
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
from datetime import datetime, timezone

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WINDOWS_DIR = os.path.join(REPO_ROOT, "Windows")
DIST_DIR = os.path.join(REPO_ROOT, "Dist", "windows")
RUNTIME_EXE = os.path.join(WINDOWS_DIR, "build", "python", "python.exe")
MODEL = os.path.join(WINDOWS_DIR, "backend", "models", "bioclip2_vit_l14.onnx")


def run(cmd, cwd):
    print(">", " ".join(cmd), flush=True)
    # npm/npx are .cmd shims on Windows, so they need the shell.
    subprocess.check_call(cmd, cwd=cwd, shell=(os.name == "nt"))


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def dir_size(path):
    return sum(os.path.getsize(os.path.join(r, f)) for r, _d, files in os.walk(path) for f in files)


def main():
    if not os.path.isfile(MODEL) or os.path.getsize(MODEL) < 100_000_000:
        sys.exit(f"BioCLIP 2 ONNX model missing or incomplete: {MODEL}")

    print("=== [1/4] Bundled Python runtime ===", flush=True)
    if "--rebuild-python" in sys.argv or not os.path.isfile(RUNTIME_EXE):
        subprocess.check_call([sys.executable, os.path.join(REPO_ROOT, "Scripts", "build_python_runtime.py")])
    else:
        print("Using existing", RUNTIME_EXE)

    print("=== [2/4] Frontend ===", flush=True)
    run(["npm", "run", "build"], WINDOWS_DIR)

    print("=== [3/4] NSIS installer ===", flush=True)
    with open(os.path.join(WINDOWS_DIR, "package.json"), encoding="utf-8") as f:
        version = json.load(f)["version"]
    shutil.rmtree(os.path.join(DIST_DIR, "win-unpacked"), ignore_errors=True)
    run(["npm", "run", "package:win"], WINDOWS_DIR)

    print("=== [4/4] Checksums & manifest ===", flush=True)
    setup_name = f"LocalShelf-{version}-Windows-FullSize-Setup-x64.exe"
    setup = os.path.join(DIST_DIR, setup_name)
    digest = sha256(setup)
    with open(os.path.join(DIST_DIR, "SHA256SUMS.txt"), "w", encoding="ascii", newline="\n") as f:
        f.write(f"{digest}  {setup_name}\n")
    manifest = {
        "product": "LocalShelf",
        "bundleIdentifier": "com.localshelf.windows",
        "version": version,
        "profile": "FullSize (BioCLIP 2 ONNX model and Python runtime bundled)",
        "architecture": "x64",
        "buildTimestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "targetOS": "Windows 10 / Windows 11 (64-bit)",
        "uncompressedFootprintBytes": dir_size(os.path.join(DIST_DIR, "win-unpacked")),
        "packages": [{
            "format": "nsis_exe",
            "filename": setup_name,
            "sizeBytes": os.path.getsize(setup),
            "sha256": digest,
            "installTarget": "%LOCALAPPDATA%\\Programs\\LocalShelf (changeable)",
        }],
    }
    with open(os.path.join(DIST_DIR, "PACKAGE_MANIFEST.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")
    print(f"Done: {setup} ({os.path.getsize(setup) / 1e6:.0f} MB)\nsha256 {digest}")


if __name__ == "__main__":
    main()
