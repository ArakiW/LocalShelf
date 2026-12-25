# LocalShelf Windows Edition (v1.4.0) — Source & Documentation Guide

LocalShelf is a high-performance, native offline media, photography, vinyl music, hardware transcoding, and AI bird recognition library for Windows 10 and Windows 11 (64-bit).

---

## 1. System Overview & Architecture

LocalShelf Windows Edition enforces strict **offline privacy** and **ADR-001 zero source modification**:
- **Desktop Shell**: Electron 33 (`electron/main.cjs`) with `sandbox: true`, single-instance locking, `will-navigate` protection, rolling backend logs (`%LOCALAPPDATA%\LocalShelfCatalog\logs\backend.log`), graceful `POST /api/system/shutdown` (with Windows `taskkill /T /F` fallback), `F11` fullscreen, native file/folder pickers, and safe `shell.openExternal` handling.
- **Frontend Workspace**: React 19, TypeScript, Vite (`React.lazy()` per-studio code splitting), Tailwind CSS, and the unified **Obsidian Darkroom** design system (`src/types/`, `src/hooks/`, 12 shared primitives in `src/components/ui/`, single-sidebar shell in `src/components/shell/`, and decomposed studio modules under `components/{birds,photobook,map,cinema,music,drives}/`) delivering sub-20ms paginated browsing and zero-rerender Hi-Res audio playback.
- **Backend AI & Catalog Engine**: Modular Python loopback service (`backend/server.py` facade + `backend/api/{state,http_utils,catalog_queries,geo_service,bird_service,media_system_service,router}.py` + `backend/core/db/{schema,library_repo,bird_repo,curation_repo,media_ops_repo,backup_health_repo}.py` behind `core/database.py`) running strictly on `127.0.0.1:48201` with Host/Origin DNS-rebinding checks, `realpath` ADR-001 enforcement, version-keyed hot caches, zero-copy read-only pagination, atomic curations, WAL checkpointing, directory-mtime incremental fast rescan, online SQLite ZIP backups, and a Windows WMI deadlock guard for reliable Python 3.13/3.14 startup.
- **BioCLIP 2+++ AI Bird Recognition**: Imageomics BioCLIP 2 (ViT-L/14) ONNX Runtime with **DirectML** (DirectX 12 GPU, serialized via internal `RLock` with `enable_mem_pattern=False` + `ORT_SEQUENTIAL`), CUDA, and CPU fallback:
  - Complete **325-species** East Asian avian taxonomy (`models/east_asia_325_taxonomy.json`: Chinese names, IOC English names, Latin binomials, 56 families, 17 orders, China 2021 National Wildlife Protection Levels — 9 `CN-I` & 51 `CN-II`, ecological guilds, and synonym aliases).
  - **Four Inference Modes**:
    - `smart`: Aspect-preserving CLIP-mean letterbox + center + foreground saliency + flip TTA + adaptive multi-scale tile rescue.
    - `deep`: **14-view 3×3 overlapping spatial pyramid + Stage-2 iterative saliency refinement + NMS multi-bird localization** (plus optional plug-in Stage-1 `models/bird_detector.onnx` YOLOv8/MegaDetector hook for up to 8 tight multi-bird boxes per frame).
    - `fast`: Aspect-preserving 2-view mode + GPU-batched `classify_batch_fast` for 3–5× faster library-wide scans.
    - `diagnostic`: Deterministic 1:1 full-canvas regression mode.
  - **Smart Telephoto / EXIF Batch Pre-Filter & Resumable Checkpointing** (`GET /api/birds/batch/preview`, `POST /api/birds/batch`): Pre-filter whole-library AI bird scans by focal length (`≥100mm`, `≥200mm`, `≥400mm`), camera body, lens, year, or folder with live candidate & resumable skip previews.
  - **Geo-Temporal Migration & Rarity Advisory**: Automatically cross-checks photo EXIF GPS + capture month against East Asian migratory seasons and China National Wildlife Protection levels.
  - **Multi-Frame Shutter Burst Consensus & Sharpness Keeper Ranking** (`POST /api/analyze/bird/burst`): Fuses up to 8 frames from a rapid shutter burst in one GPU batch while ranking every frame by pure-NumPy Laplacian focus sharpness to automatically crown the sharpest keeper frame.
  - **Offline Few-Shot Personal Prototype Adaptation**: Gently blends user-confirmed 768-dim visual centroids into the species prototype matrix (`alpha=0.10`), boosting difficult plumage/lens shots offline without overfitting.
  - **768-Dim Visual Similarity Search ("Find Similar Birds")** (`GET /api/birds/similar`): Sub-5ms cosine search across analyzed library birds.
  - **Interactive Manual ROI Crop**, mathematically invariant Presence Gate (`peakCosine >= 0.70`), 4-tier Honest Uncertainty Policy, look-alike alerts, Ornithological Life List, protection-level filters, **China BirdReport (`birdreport.cn`) CSV**, **19-column eBird Record Format CSV**, **Excel UTF-8 BOM CSV**, and **JSON** export.
- **Real Local Media Management**:
  - **Zero-Copy 70k+ Paginated Library, Hot Caches & Boot Pre-Warmer**: Version-keyed facets/geo/timeline caches + background startup pre-warmer + zero-copy pagination over 70,000+ photos and 4,000+ films; full-library Knowledge Graph & Quote indexing across all films.
  - **Year × Month Timeline Scrubber & "On This Day" (那年今日) Photo Memories** (`GET /api/photos/timeline`, `GET /api/photos/on-this-day`, click any memory thumbnail to open directly in the 100% Loupe Lightbox), plus city/wetland and `≥200mm` telephoto quick filters.
  - **Directory-mtime Incremental Fast Rescan** (`POST /api/roots/rescan` with `forceFull=false`): Skips unchanged directories on re-sync for seconds-scale library refreshes, with a one-click `全量重扫` fallback.
  - **Perceptual dHash Visual Similarity & Sharpness Keeper Finder** (`GET /api/library/similar-photos`): Clusters visually near-duplicate / burst photos via 64-bit dHash LSH + Union-Find and crowns the sharpest keeper via Laplacian focus variance, strictly read-only.
  - **Online SQLite Catalog Backup & Integrity-Checked Live Restore ZIP** (`POST /api/catalog/backup`, `POST /api/catalog/restore`, `GET /api/catalog/backups`): Safe hot backup & live restore (with automatic pre-restore safety snapshot) of bird life list, personal prototypes, ratings, tags, collections, and FTS5 indices.
  - **Photobook Collections, Multi-Select Batch Curation & ADR-001 Safe Copy Export** (`POST /api/curation/batch`, `POST /api/collections/export`).
  - **100% Loupe Real-Time Canvas RGB Exposure Histogram** + **Laplacian Focus Sharpness Meter** (`GET /api/photos/sharpness`).
  - Native HEIC/HEIF (`pillow-heif`) and RAW EXIF extraction (`.ARW`, `.DNG`, `.CR3`, `.NEF`, `.ORF`, `.RW2`, `.RAF`).
  - Automatic `ffmpeg` video keyframe poster thumbnails, `ffprobe` real stream inspection, **Embedded MKV/MP4 Soft-Subtitle Extraction to WebVTT & FTS5 Quote Indexing** (`GET /api/subtitles/embedded.vtt`, `POST /api/subtitles/index-embedded`), smart Movie vs. Camera Clip separation, and multi-edition film grouping.
  - **Full-Library FTS5 Subtitle Dialogue Studio** (searches all indexed SRT/ASS lines, launches external player at exact timestamp, exports 1080×1350 Quote Poster PNGs).
  - **Interactive SVG Cinematic Knowledge Graph** connecting creators/studios to real local library works & genres.
  - **Real Interactive Travel & Birding Map (Google Maps, Baidu Maps BD-09, Gaode/Amap GCJ-02, CartoDB Dark)** powered by Leaflet with automatic China WGS-84 → GCJ-02/BD-09 datum alignment, **Offline Reverse Geocoder** (Chinese cities, 39 East Asian birding wetlands/reserves, and global travel hubs), Travel Passport counter (`已点亮 X 国 · Y 城`), city filter, and **GPX / KML Track Export** (`GET /api/map/export`).
  - **Persistent Cross-Studio Hi-Res Audio Mini-Player** with live Web Audio API spectrum visualizer.
  - **Real FFmpeg Hardware Transcoder** (`backend/core/transcoder.py`), **Private Cloud / Immich / SMB Node Manager**, and **Library Health & Read-Only Duplicate Audit**.

---

## 2. Quick Start: Developing, Testing & Running Locally

### Prerequisites
- Node.js ≥ 18.x
- Python ≥ 3.10 with `onnxruntime-directml` (or `onnxruntime`), `numpy`, `pillow`, `pillow-heif`, `mutagen`
- Optional (recommended for video thumbnails, `ffprobe`, and Hardware Transcoder): `ffmpeg` and `ffprobe` on `PATH`

### Running in Development Mode
```powershell
# 1. Install frontend & Electron dependencies
cd Windows
npm ci

# 2. Start the Python backend engine (port 48201)
python backend\server.py 48201

# 3. Start Vite dev server (port 5173) or build production bundle
npm run dev
# or: npm run build

# 4. Launch Electron desktop app
npx electron .
```

### Running the Automated Test Suites
Both suites run in isolated temporary catalogs (`LOCALSHELF_CATALOG_DIR`) and never touch `%LOCALAPPDATA%\LocalShelfCatalog`:
```powershell
# Fast zero-ONNX unit & security regression suite (21 tests, <2s, runs in GitHub Actions CI)
python Windows\backend\tests\test_unit_core.py

# Full E2E integration suite (12 tests including BioCLIP 2 ONNX & FFmpeg)
python Windows\backend\tests\test_localshelf.py
```

### Headless Bird Identification CLI
```powershell
python Windows\backend\cli.py --analyze-bird-image Windows\backend\fixtures\ICE_9576.jpg --mode smart
```

### Packaging the Windows Installer
```powershell
python Scripts\package_windows.py
```
Outputs `Dist/windows/LocalShelf-1.4.0-Windows-FullSize-Setup-x64.exe`, `SHA256SUMS.txt`, and `PACKAGE_MANIFEST.json`.

See [API_REFERENCE.md](API_REFERENCE.md) and [ARCHITECTURE.md](ARCHITECTURE.md) for technical details.
