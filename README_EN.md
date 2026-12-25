# LocalShelf — Offline Media, RAW Photo & East Asian AI Birding Studio for Windows

[![Ko-fi](https://img.shields.io/badge/Ko--fi-Buy%20me%20a%20Cold%20Cola%20%7C%20请我喝冰可乐-FF5E5B?style=for-the-badge&logo=ko-fi&logoColor=white)](https://ko-fi.com/arakiw)

[简体中文](README.md) | **English**

**LocalShelf** is a high-performance, **offline-first, strictly read-only (ADR-001)** desktop media library and AI bird recognition workbench built for Windows 10 / 11 (x64). Engineered for power users with **70,000+ RAW/HEIC photos, thousands of 4K/HDR films and anime series, and lossless vinyl/FLAC archives**, it pairs local disk & NAS indexing with an on-device **Imageomics BioCLIP 2 (ViT-L/14) + DirectML GPU** bird classifier covering 325 East Asian species.

> **Privacy & ADR-001 Read-Only Guarantee**: LocalShelf never writes thumbnails, databases, sidecar files, or transcoded outputs into your source media drives or NAS shares, and never modifies or deletes original files. All SQLite catalogs, thumbnail caches, extracted subtitles, collection export copies, and online backup archives live strictly under `%LOCALAPPDATA%\LocalShelfCatalog`.
>
> **AI Model Weights Note**: This Git repository contains all open-source code and the 325-species East Asian prototype matrix. The 1.16 GB `bioclip2_vit_l14.onnx` visual encoder is hosted as an asset on [GitHub Releases (`v1.4.0`)](https://github.com/ArakiW/LocalShelf/releases/tag/v1.4.0) and can be downloaded with one command or exported directly from Hugging Face.

![Platform](https://img.shields.io/badge/platform-Windows%2010%20%2F%2011%20x64-0078D6)
![Version](https://img.shields.io/badge/version-v1.4.0-brightgreen)
![AI](https://img.shields.io/badge/AI-BioCLIP%202%20ONNX%20DirectML-10b981)
![Storage](https://img.shields.io/badge/storage-ADR--001%20Read--Only-success)
![License](https://img.shields.io/badge/license-MIT-blue)

---

## Key Features (11 Dedicated Studios)

| Studio / Module | Highlights |
|---|---|
| **BioCLIP 2+++ AI Bird Studio** | ✅ Full **325-species East Asian avian taxonomy** (Chinese/English/Latin names, 56 families, 17 orders, **China 2021 National Wildlife Protection levels — 9 `CN-I` & 51 `CN-II`**, ecological guilds); DirectML / CUDA / CPU acceleration; 4 inference modes (`smart`, `deep` 14-view 3×3 spatial pyramid + Stage-2 iterative saliency refinement, `fast` GPU batch, `diagnostic`); plug-in `bird_detector.onnx` two-stage YOLO/MegaDetector hook; **telephoto (`≥100/200/400mm`), camera, lens & year batch pre-filtering with resumable checkpointing**; multi-frame shutter burst consensus + sharpness keeper ranking; **offline Few-Shot Personal Prototype Adaptation**; 768D visual similarity search; geo-temporal migration & protection advisories; exports **China BirdReport (`birdreport.cn`) CSV, 19-column eBird Record Format CSV, Excel UTF-8 CSV, and JSON** |
| **Photobook & RAW Workbench** | ✅ Zero-copy server-side pagination & versioned hot caches built for **70,000+ photos** (~4 ms warm paging); native **HEIC/HEIF** and **RAW (ARW/DNG/CR3/NEF/ORF/RW2/RAF)** pairing & EXIF parsing; **Year × Month Timeline Scrubber** and **"On This Day" memories bar** (click any memory thumbnail to open directly in the 100% Loupe); live HTML5 Canvas **RGB Exposure Histogram + Laplacian Focus Sharpness Meter**; custom Collections, multi-select batch curation, and ADR-001 safe copy export |
| **Real Travel & Birding GPS Map** | ✅ Interactive Leaflet map with **Google Maps (Satellite Hybrid / Road / Terrain), Baidu Maps (`EPSG:BD09MC` Ellipsoidal Mercator + BD-09), Gaode/Amap (GCJ-02), and CartoDB Dark**, including automatic China datum alignment; **100% offline reverse geocoder** (~180 Chinese cities, 39 East Asian birding wetlands/reserves, 75 global hubs); Travel Passport counter (`Countries / Cities / Wetlands`), route polylines, and **GPX 1.1 / Google Earth KML** track export |
| **Cinema & Anime Series Rails** | ✅ Smart Movie vs. Camera Clip (`DSC*` / `DJI_*`) separation, multi-edition cut grouping, Kodi `.nfo` parsing, `ffmpeg` keyframe poster generation, and cached `ffprobe` stream inspection; **embedded MKV/MP4 soft-subtitle extraction to WebVTT** for browser playback + **one-click indexing into FTS5 Quote Search**; one-click launch in `mpv` / `VLC` / `PotPlayer` / `MPC-HC` at exact timestamps |
| **Subtitle Dialogue & Knowledge Graph** | ✅ Bilingual CJK + Latin SQLite FTS5 search across external and extracted embedded subtitle cues, **1080×1350 Quote Poster PNG export**, and an interactive SVG Knowledge Graph linking directors/studios across the full film catalog |
| **Local Music & Vinyl Studio** | ✅ Lossless FLAC / ALAC / WAV / OPUS / MP3 library with embedded cover art, zero-rerender HiDPI Canvas Web Audio spectrum visualizer, and a **ref-driven persistent cross-studio mini-player** |
| **Hardware FFmpeg Transcoder & Private Cloud** | ✅ Auto-probed **NVIDIA NVENC / Intel QSV / AMD AMF** hardware encoding with live FPS/ETA and `realpath` ADR-001 output-directory guards; **Immich / SMB / WebDAV (with Basic Auth) / fnOS** node connectivity & latency checks |
| **Drives, Visual Similarity & Backup/Restore** | ✅ **Directory-mtime incremental fast rescan** for seconds-scale library updates (with automatic full-scan fallback when deleted folders affect series/albums); read-only SHA-256 byte-exact duplicate audit; **64-bit perceptual dHash visual similarity clustering + Laplacian sharpness keeper ranking**; **online SQLite ZIP backup & integrity-checked live restore** (with automatic pre-restore safety snapshot and zip-bomb size ceiling) |

---

## Modular Architecture & Hardening (v1.4.x)

- **Modular Backend Split**:
  - `Windows/backend/core/db/` splits SQLite persistence into 6 focused repository mixins (`schema`, `library_repo`, `bird_repo`, `curation_repo`, `media_ops_repo`, `backup_health_repo`) behind the `core/database.py` compatibility facade, adding version-keyed lookup caches, locked atomic `set_curation()`, single-transaction `batch_curate()`, and `PRAGMA wal_checkpoint(TRUNCATE)` shutdown.
  - `Windows/backend/api/` splits the loopback HTTP server into 7 modules (`state`, `http_utils`, `catalog_queries`, `geo_service`, `bird_service`, `media_system_service`, `router`) behind the `server.py` facade while keeping all 56 REST routes intact, adding `Host`/`Origin` DNS-rebinding guards, `realpath` ADR-001 containment, a media extension allowlist for OS open actions, and `POST /api/system/shutdown`.
  - **AI & Electron Reliability**: `bioclip2_onnx.py` serializes DirectML inference via an internal `RLock` with `enable_mem_pattern = False` + `ORT_SEQUENTIAL`; Electron (`electron/main.cjs`) enables `sandbox: true`, a `will-navigate` guard, single-instance locking, rolling `%LOCALAPPDATA%\LocalShelfCatalog\logs\backend.log`, and graceful backend shutdown with Windows `taskkill /T /F` fallback.
- **Unified "Obsidian Darkroom" Frontend System**:
  - Standardized CSS tokens, 12 shared UI primitives (`src/components/ui/`), domain TypeScript modules (`src/types/`), cached hooks (`src/hooks/`), a decluttered single-sidebar shell (`src/components/shell/`), and decomposed studio sub-modules (`components/{birds,photobook,map,cinema,music,drives}/`) eliminating native `window.confirm` prompts and redundant refetches.

---

## Large-Library Performance Profile

Measured on large multi-terabyte local test catalogs (tens of thousands of RAW/HEIC photos, thousands of HD/4K videos, and lossless albums on Windows 11 + DirectML):

| Endpoint / Metric | Typical Result |
|---|---|
| `GET /api/photos?page=1&pageSize=60` (warm paging at scale) | **~4 ms** (zero-copy hot cache + per-page enrichment) |
| `GET /api/facets` (cameras, lenses, cities, years, telephoto counts) | **~3 ms** (version-keyed cache) |
| `GET /api/photos/timeline` (multi-year monthly breakdown) | **~2 ms** |
| `GET /api/birds/batch/preview?minFocalLength=200` | **<50 ms** (isolates telephoto wildlife shots, skipping wide/phone frames) |
| Vite production bundle (`React.lazy()` across 11 studios) | **~260 kB entry class**, zero chunk-size warnings |
| Dual automated test suite (`test_unit_core.py` + `test_localshelf.py`) | **21 zero-ONNX unit/security tests (<2s, wired in CI) + 12 full E2E tests** |

---

## Quick Start

### Prerequisites
- **OS**: Windows 10 (Build 19041+) or Windows 11 (64-bit)
- **Node.js**: ≥ 18.x
- **Python**: ≥ 3.10 (3.11 – 3.14 recommended), with runtime dependencies:
  ```powershell
  pip install onnxruntime-directml numpy pillow pillow-heif mutagen
  ```
- **Optional (recommended)**: `ffmpeg` and `ffprobe` on `PATH` for video keyframe posters, embedded MKV subtitle extraction, and hardware transcoding.

### 1. Clone & Fetch the BioCLIP 2 ONNX Model
```powershell
git clone https://github.com/ArakiW/LocalShelf.git
cd LocalShelf

# Option A (recommended): download & SHA-256 verify from GitHub Releases (~1.16 GB)
python Scripts\download_model.py

# Option B: export directly from Hugging Face (imageomics/bioclip-2, requires torch & open_clip_torch)
python Windows\backend\models\export_onnx.py
```

### 2. Run Locally in Development Mode
```powershell
# Install frontend & Electron dependencies
cd Windows
npm ci

# Terminal 1: Start Python loopback engine (127.0.0.1:48201)
python backend\server.py 48201

# Terminal 2: Start Vite dev server (http://localhost:5173)
npm run dev

# Terminal 3 (optional): Launch Electron desktop shell
npx electron .
```

### 3. Run the Automated Test Suites
Both suites run in isolated temporary directories (`LOCALSHELF_CATALOG_DIR`) and never touch `%LOCALAPPDATA%\LocalShelfCatalog`:
```powershell
# Fast zero-ONNX unit & security regression suite (21 tests, <2s, runs in GitHub Actions CI)
python Windows\backend\tests\test_unit_core.py

# Full E2E integration suite (12 tests: BioCLIP 2 ONNX inference, FFmpeg transcoding, backup/restore, MKV FTS)
python Windows\backend\tests\test_localshelf.py
```

### 4. Headless Bird Identification CLI
```powershell
python Windows\backend\cli.py --analyze-bird-image Windows\backend\fixtures\ICE_9576.jpg --mode smart
```

### 5. Build the Standalone Windows NSIS Installer
```powershell
python Scripts\package_windows.py
```
Outputs `Dist/windows/LocalShelf-1.4.0-Windows-FullSize-Setup-x64.exe` with an embedded private Python runtime and the BioCLIP 2 ONNX model (no system Python required for end users). See [Windows/DEPLOYMENT_GUIDE.md](Windows/DEPLOYMENT_GUIDE.md).

---

## Optional: Plug-In Two-Stage Offline Bird Detector

For ultra-distant birds occupying `<5%` of the frame or dense mixed flocks (5–8 birds per shot), place any standard YOLOv8 / YOLOv11 (COCO 80-class; automatically selects `class 14: bird`) or single-class bird/MegaDetector ONNX file at:
```text
Windows/backend/models/bird_detector.onnx
```
On restart, `deep` mode automatically activates the Stage-1 tight-box detector → Stage-2 BioCLIP 2 classification pipeline with zero extra Python packages.

---

## Project Structure

```text
LocalShelf/
├── README.md                              # Simplified Chinese primary README
├── README_EN.md                           # English README
├── LICENSE                                # MIT License
├── THIRD-PARTY-NOTICES.md                 # Third-party software & model attributions
├── Scripts/
│   ├── download_model.py                  # One-command BioCLIP 2 ONNX downloader + SHA-256 check
│   ├── build_python_runtime.py            # Private embeddable Windows Python runtime builder
│   └── package_windows.py                 # Full NSIS installer & SHA256SUMS packager
└── Windows/
    ├── ARCHITECTURE.md                    # System architecture & subsystem design
    ├── API_REFERENCE.md                   # Complete local REST API documentation (v1.4.0)
    ├── DEPLOYMENT_GUIDE.md                # Packaging & hardware recommendations
    ├── electron/                          # Electron 33 desktop shell (sandbox:true, single-instance, graceful quit)
    ├── frontend/                          # React 19 + TypeScript + Obsidian Darkroom Design System
    │   └── src/
    │       ├── types/ & hooks/            # Shared domain types & cached hooks
    │       ├── components/ui/ & shell/    # 12 shared UI primitives & unified navigation shell
    │       └── components/{birds,photobook,map,cinema,music,drives}/ # Modular studio sub-components
    └── backend/
        ├── server.py                      # Compatibility facade & CLI entry point
        ├── api/                           # Modular HTTP router, query, geo, bird & system services
        ├── cli.py                         # Headless bird identification CLI
        ├── core/                          # Scanner, offline geocoder, dHash, transcoder & core/db/ repos
        ├── fixtures/                      # Single-source regression fixtures (no duplicate frontend copy)
        ├── models/                        # BioCLIP 2+++ ONNX engine & 325-species taxonomy
        └── tests/                         # 21 zero-ONNX unit tests + 12 E2E integration tests
```

---

## Documentation

- [Technical Architecture (Windows/ARCHITECTURE.md)](Windows/ARCHITECTURE.md)
- [REST API Reference (Windows/API_REFERENCE.md)](Windows/API_REFERENCE.md)
- [Packaging & Deployment Guide (Windows/DEPLOYMENT_GUIDE.md)](Windows/DEPLOYMENT_GUIDE.md)
- [Third-Party Notices (THIRD-PARTY-NOTICES.md)](THIRD-PARTY-NOTICES.md)

---

## License

Source code is licensed under the [MIT License](LICENSE). BioCLIP 2 pretrained model weights and third-party components are governed by their respective upstream licenses; see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
