"""Builds the private Python runtime bundled with the Windows installer.

Creates Windows/build/python: the official embeddable CPython for the same version as the
interpreter running this script, plus the backend dependencies installed into Lib/site-packages.

Usage (from any directory, with a 64-bit CPython that has pip):
    python Scripts/build_python_runtime.py
"""
import os
import shutil
import subprocess
import sys
import urllib.request
import zipfile

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WINDOWS_DIR = os.path.join(REPO_ROOT, "Windows")
BUILD_DIR = os.path.join(WINDOWS_DIR, "build")
CACHE_DIR = os.path.join(BUILD_DIR, "cache")
TARGET = os.path.join(BUILD_DIR, "python")

# Runtime dependencies of backend/server.py (stdlib otherwise).
REQUIREMENTS = ["onnxruntime-directml", "numpy", "pillow", "pillow-heif", "mutagen"]

# Not needed at runtime; removed to keep the installer smaller.
PRUNE_DIRS = {"__pycache__", "tests", "test"}


def main():
    if sys.maxsize <= 2**32:
        sys.exit("A 64-bit Python is required.")
    ver = "%d.%d.%d" % sys.version_info[:3]
    tag = "%d%d" % sys.version_info[:2]
    url = f"https://www.python.org/ftp/python/{ver}/python-{ver}-embed-amd64.zip"
    os.makedirs(CACHE_DIR, exist_ok=True)
    archive = os.path.join(CACHE_DIR, os.path.basename(url))
    if not os.path.isfile(archive):
        print(f"Downloading {url}", flush=True)
        urllib.request.urlretrieve(url, archive + ".part")
        os.replace(archive + ".part", archive)

    if os.path.isdir(TARGET):
        shutil.rmtree(TARGET)
    with zipfile.ZipFile(archive) as z:
        z.extractall(TARGET)

    # Enable Lib\site-packages in the embeddable distribution's path file.
    pth = os.path.join(TARGET, f"python{tag}._pth")
    with open(pth, "w", encoding="ascii") as f:
        f.write(f"python{tag}.zip\n.\nLib\\site-packages\n")

    site_packages = os.path.join(TARGET, "Lib", "site-packages")
    print("Installing: " + ", ".join(REQUIREMENTS), flush=True)
    subprocess.check_call([
        sys.executable, "-m", "pip", "install", "--disable-pip-version-check", "--no-warn-script-location",
        "--only-binary=:all:", "--target", site_packages,
        "--python-version", ver, "--platform", "win_amd64", "--implementation", "cp",
        *REQUIREMENTS,
    ])

    for root, dirs, _files in os.walk(site_packages, topdown=True):
        for d in list(dirs):
            if d in PRUNE_DIRS:
                shutil.rmtree(os.path.join(root, d), ignore_errors=True)
                dirs.remove(d)
    shutil.rmtree(os.path.join(site_packages, "bin"), ignore_errors=True)

    # Smoke test the bundled interpreter in isolation.
    exe = os.path.join(TARGET, "python.exe")
    out = subprocess.check_output([
        exe, "-B", "-c",
        "import onnxruntime, numpy, PIL, pillow_heif, mutagen, sqlite3; "
        "print(onnxruntime.__version__, onnxruntime.get_available_providers())",
    ], env={"SYSTEMROOT": os.environ.get("SYSTEMROOT", r"C:\Windows")}, text=True)
    print("Bundled runtime OK:", out.strip())


if __name__ == "__main__":
    main()
