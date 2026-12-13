# LocalShelf Windows Packaging & Deployment Guide

This guide describes how to build, test, and distribute LocalShelf Windows packages.

---

## 1. Distribution Target

**NSIS Setup Installer (`LocalShelf-<version>-Windows-FullSize-Setup-x64.exe`)**
- Per-user install (no admin rights) to `%LOCALAPPDATA%\Programs\LocalShelf`; the folder can be changed in the wizard.
- Creates Start Menu and Desktop shortcuts and an entry in Settings &rarr; Apps.
- Bundles the BioCLIP 2 ONNX model and a private Python 3 runtime with onnxruntime-directml, numpy, Pillow, pillow-heif and mutagen. No system Python is needed.
- Uninstalling removes the program but keeps the catalog in `%LOCALAPPDATA%\LocalShelfCatalog`.

---

## 2. Packaging Script

From the repository root:
```bash
python Scripts/package_windows.py
```

1. **Python runtime**: `Scripts/build_python_runtime.py` downloads the official embeddable CPython matching the build interpreter and installs the backend dependencies into `Windows/build/python` (skipped if it exists; `--rebuild-python` forces it).
2. **Frontend**: `vite build` into `Windows/dist/`.
3. **Installer**: `electron-builder --win nsis --x64`. The backend and Python runtime are copied to `resources/` outside `app.asar`.
4. **Checksums**: `SHA256SUMS.txt` and `PACKAGE_MANIFEST.json`.

The executables are not code-signed, so SmartScreen will warn on first run until a signing certificate is configured (`CSC_LINK` / `CSC_KEY_PASSWORD`).

---

## 3. Hardware Requirements & Recommendations

| Component | Minimum | Recommended |
| :--- | :--- | :--- |
| **OS** | Windows 10 (Build 19041+) 64-bit | Windows 11 (64-bit) |
| **Processor** | Intel Core i3 (6th Gen) / AMD Ryzen 3 | Intel Core i7 / AMD Ryzen 7 |
| **Memory** | 8 GB RAM | 16 GB RAM or higher |
| **Storage** | 2 GB free disk space | High-speed NVMe SSD |
| **Graphics** | DirectX 12 compatible GPU (Intel HD 520+) | Nvidia GeForce RTX / AMD Radeon RX |
| **AI Driver** | DirectML (Included in Windows 10/11) | DirectML or CUDA 12.x |
