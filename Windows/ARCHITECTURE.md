# LocalShelf Windows Technical Architecture & Specifications (v1.4.0)

## 1. High-Level Architectural Diagram

```text
┌────────────────────────────────────────────────────────────────────────┐
│                        LocalShelf Desktop Shell                        │
│      (Electron 33 • Chromium • Node.js • Safe External Links IPC)      │
└────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│     React 19 + TypeScript + Tailwind CSS (React.lazy Code-Split)       │
│                                                                        │
│  [11 Dedicated Full-Fidelity Studios · 263 kB Entry Chunk]             │
│  ├── Tactile Cinema Rail          ├── Photobook & RAW Workbench        │
│  ├── Anime Series Rail            ├── BioCLIP 2+++ Birds Studio        │
│  ├── Subtitle & Dialogue Studio   ├── Real Travel & Birding Map        │
│  ├── Cinematic Knowledge Graph    ├── Local Music & Vinyl Studio       │
│  ├── Hardware Media Transcoder    ├── Immich & Private Cloud Sync      │
│  └── Storage, dHash Keeper & Online Backup/Restore Manager             │
└────────────────────────────────────────────────────────────────────────┘
                                    │
         HTTP JSON REST IPC (Strict Loopback 127.0.0.1:48201)
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│            Python 3 Local Loopback Engine (server.py v1.4.0)           │
│                                                                        │
│  ├── BioCLIP 2+++ ONNX Inference Engine (DirectML / CUDA / CPU)        │
│  │   ├── Imageomics BioCLIP 2 (ViT-L/14) + Optional bird_detector.onnx │
│  │   ├── 14-View Spatial Pyramid + Stage-2 Saliency Refinement         │
│  │   ├── 325-Taxa Matrix + Offline Few-Shot Personal Prototypes        │
│  │   └── Geo-Temporal Migration Advisory & Burst Consensus             │
│  │                                                                     │
│  ├── Zero-Copy 70k+ SQLite WAL Catalog & Hot Caches (database.py)      │
│  │   ├── Monotonic Versioned Caches + Background Boot Pre-Warmer       │
│  │   ├── Bilingual CJK + Latin FTS5 Search & Embedded MKV Sub Indexing │
│  │   └── Online SQLite Backup & Live Integrity-Checked Restore ZIP     │
│  │                                                                     │
│  ├── Incremental Directory-mtime Scanner & HEIC/RAW Pairing            │
│  │   └── dir_scan_cache + Burst Grouping + FFprobe Stream Cache        │
│  │                                                                     │
│  ├── Offline Reverse Geocoder (geocoder.py) & Perceptual dHash LSH     │
│  │   ├── ~180 CN Cities + 39 East Asian Birding Wetlands + 75 Global   │
│  │   └── 64-bit dHash Clustering + Laplacian Focus Sharpness Keeper    │
│  │                                                                     │
│  └── Hardware FFmpeg Transcoder (NVENC/QSV/AMF) & Network Nodes        │
└────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                     Host Operating System Layer                        │
│   • NTFS Fixed HDDs (Read-Only)   • SMB Network Shares (Read-Only)     │
│   • Direct3D 12 GPU Device        • %LOCALAPPDATA%\LocalShelfCatalog   │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Key Subsystems & Design Choices

### 2.1 BioCLIP 2+++ Hardware AI Bird Recognition
- **Backbone**: Official Imageomics BioCLIP 2 (ViT-L/14) exported to ONNX (opset 17, dynamic batch size) with a Windows WMI guard (`platform._wmi = None`) for Python 3.13/3.14 startup safety.
- **Execution Providers**: `DmlExecutionProvider` (DirectX 12 GPU), `CUDAExecutionProvider`, and `CPUExecutionProvider` fallback.
- **Multi-Bird & Distant-Bird Localization**:
  - Built-in `deep` mode executes a 14-view 3×3 overlapping spatial pyramid + NMS + Stage-2 iterative saliency refinement (up to 6 birds per frame).
  - Optional Stage-1 plug-in: dropping a YOLOv8/YOLOv11/MegaDetector ONNX model at `Windows/backend/models/bird_detector.onnx` automatically activates pure-NumPy two-stage tight-box detection (up to 8 birds per frame) before BioCLIP 2 classification.
- **Presence Gate, Honest Uncertainty & Few-Shot Adaptation**:
  - Mathematically invariant peak-cosine gate (`peakCosine >= 0.70`) rejects non-bird scenes with 0% false positives on test negatives.
  - 4-tier taxonomic hierarchy (`SPECIES_CANDIDATE` → `GENUS_CANDIDATE` → `FAMILY_CANDIDATE` → `UNIDENTIFIED_BIRD`) with look-alike margin alerts and geo-temporal migration/protection advisories.
  - Offline Few-Shot Personal Prototype Adaptation gently blends user-confirmed 768-dim L2 centroids (`alpha <= 0.10`) into the 325-species matrix without overwriting base weights.
- **Smart Telephoto Pre-Filter & Standard Exports**:
  - Filters whole-library batch scans by EXIF focal length (`≥100/200/400mm`), camera, lens, year, or folder with resumable `bird_analysis_log` checkpointing.
  - Exports **China BirdReport (`birdreport.cn`) UTF-8 BOM CSV**, **19-column eBird Record Format CSV**, **Excel UTF-8 BOM CSV**, and **JSON**.

### 2.2 70,000+ Asset Scale & ADR-001 Read-Only Guarantees
- **Zero-Copy Pagination & Hot Caches**: `get_payloads_readonly()` + per-page enrichment + monotonic version counters keep warm pagination at ~4 ms, facets at ~3 ms, and 20-year timelines at ~2 ms across 70,000+ photos; a background boot thread pre-warms caches immediately on server start.
- **Directory-mtime Incremental Fast Rescan**: `dir_scan_cache` tracks per-directory `mtime` and entry count to skip unchanged folders during routine refreshes (`forceFull=false`).
- **ADR-001 Strict Read-Only Guarantee**: Source disks and NAS shares are never written to or modified. Catalog SQLite DB, thumbnails, `subcache/` extracted VTT subtitles, collection copy exports, transcoded outputs, and online ZIP backups live exclusively inside `%LOCALAPPDATA%\LocalShelfCatalog`.
- **Online Backup & Integrity-Checked Live Restore**: Uses `sqlite3.Connection.backup()` both ways; every restore verifies `PRAGMA integrity_check`, checks core tables, creates an automatic `localshelf_pre_restore_*.zip` safety snapshot first, and invalidates all hot caches live.

### 2.3 Real Interactive Map & Offline Reverse Geocoding
- **Leaflet Multi-Provider Map**: Google Satellite Hybrid / Road / Terrain, Baidu Maps (`EPSG:BD09MC` Ellipsoidal Mercator + `WGS-84 → BD-09`), Gaode/Amap (`WGS-84 → GCJ-02`), and CartoDB Dark.
- **Offline Reverse Geocoder**: 0.02°-grid memoized lookup (<0.05 ms) mapping coordinates to Chinese cities, 39 East Asian birding wetlands/reserves, and 75 international hubs, powering Travel Passport counts and GPX 1.1 / Google Earth KML track export.

### 2.4 Bilingual CJK FTS5 Search & Embedded MKV Subtitles
- Built on SQLite FTS5 with unigram/bigram CJK + Latin tokenization across films, series, photos, birds, external SRT/ASS files, and on-demand extracted embedded MKV/MP4 text subtitles (`POST /api/subtitles/index-embedded`).
