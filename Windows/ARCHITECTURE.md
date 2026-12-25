# LocalShelf Windows Technical Architecture & Specifications (v1.4.0)

## 1. High-Level Architectural Diagram

```text
┌────────────────────────────────────────────────────────────────────────┐
│                        LocalShelf Desktop Shell                        │
│   Electron 33 • sandbox:true • Single-Instance Lock • will-navigate    │
│   Rolling backend.log • Graceful POST /api/system/shutdown + taskkill  │
└────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│     React 19 + TypeScript + Tailwind CSS ("Obsidian Darkroom" UI)      │
│                                                                        │
│  ├── Shell (`src/components/shell/`)                                   │
│  │   └── Single w-60 SidebarNav • 48px AppHeader • 28px StatusBar      │
│  │       • Ref-driven MiniAudioPlayer (zero App re-renders)            │
│  ├── Shared Primitives (`src/components/ui/`, `src/types/`, `hooks/`)  │
│  │   └── 12 primitives (StudioHeader, Panel, Button, Badge, Modal,     │
│  │       ConfirmDialog, Toast, Pagination, KpiCard, Toolbar, ...)      │
│  │       + cached FacetsProvider / useExternalPlayers / AbortSignal    │
│  └── 11 Lazy-Loaded Studios (`components/{birds,photobook,map,         │
│      cinema,music,drives}/` + Anime, Subtitles, Graph, Transcoder,     │
│      Private Cloud)                                                    │
└────────────────────────────────────────────────────────────────────────┘
                                    │
     HTTP JSON REST IPC (Strict Loopback 127.0.0.1:48201 • Host/Origin)
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│     Python 3 Loopback Engine (`server.py` facade + `api/` package)     │
│                                                                        │
│  ├── `api/` Modular HTTP & Service Layer                               │
│  │   ├── `state.py`               AppState, fixture boot, shutdown()   │
│  │   ├── `http_utils.py`          Host/Origin guard, HEAD/Range, 400s  │
│  │   ├── `router.py`              56 REST routes + /api/system/shutdown│
│  │   ├── `catalog_queries.py`     Zero-copy paging, facets, search     │
│  │   ├── `geo_service.py`         Map points, travel pins, GPX/KML     │
│  │   ├── `bird_service.py`        Single/burst/batch AI + CSV exports  │
│  │   └── `media_system_service.py` realpath OS open/reveal, roots, VTT │
│  │                                                                     │
│  ├── `core/db/` Modular SQLite WAL Repository (`database.py` facade)   │
│  │   ├── `schema.py`              WAL, busy_timeout, version caches    │
│  │   ├── `library_repo.py`        Roots, payloads, CJK FTS5, MKV cues  │
│  │   ├── `bird_repo.py`           Observations, 768D matrix, summary   │
│  │   ├── `curation_repo.py`       Atomic curations, single-txn batch   │
│  │   ├── `media_ops_repo.py`      Playback, probe, nodes, jobs, dHash  │
│  │   └── `backup_health_repo.py`  Online ZIP backup/restore, dup audit │
│  │                                                                     │
│  ├── `models/bioclip2_onnx.py`    BioCLIP 2+++ ONNX (DirectML/CUDA/CPU)│
│  └── `core/` Scanners & Media Ops (library_scanner, transcoder,        │
│      geocoder, visual_dedup, media_parser, photo_pairing, network)     │
└────────────────────────────────────────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                     Host Operating System Layer                        │
│   • Local Disks (ADR-001 Read-Only) • SMB Shares (ADR-001 Read-Only)   │
│   • Direct3D 12 GPU Device          • %LOCALAPPDATA%\LocalShelfCatalog │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Backend Modular Architecture

### 2.1 Compatibility Facades & Single-Responsibility Packages
- **`Windows/backend/server.py`** acts as the CLI entry point (`python backend/server.py [port]`) and compatibility facade, re-exporting core runtime bindings (`LocalShelfAPIHandler`, `catalog_db`, `classifier`, `FIXTURES_DIR`, `resource_id`, `subcache_dir`, `SUBPROCESS_FLAGS`, `VERSION`, `run_server`) from **`Windows/backend/api/`**:
  - `api/state.py` — `AppState` container holding DB, scanner, transcoder, network manager, classifier, hot caches, boot pre-warmer, and graceful `shutdown()`.
  - `api/http_utils.py` — `Host` DNS-rebinding guard, `Origin` validation (allowing loopback + Electron `file:///` while blocking foreign origins and browser `Origin: null` mutations), `HEAD`-safe JSON/text responders, `Range` byte streaming, strict body/query parsing (`400` on invalid input), and Windows-safe timestamp formatting.
  - `api/catalog_queries.py` — Zero-copy paginated queries over cached payloads, version-keyed facets/timeline caches, safe deep-copied series episode enrichment, full-library creator graph, and unified search.
  - `api/geo_service.py` — Geotagged photo cache, travel & birding pins, map filtering, and GPX 1.1 / KML 2.2 export.
  - `api/bird_service.py` — Single-photo analysis, shutter burst consensus, multi-shot confirmation & personal prototype refresh, GPU-batched `BirdBatch` worker, and O(1) lookup CSV / eBird / China BirdReport exports.
  - `api/media_system_service.py` — External player discovery, `realpath`-guarded OS reveal/open with media extension allowlist, root registration (blocking catalog overlap & bidirectional parent/child root nesting), collection copy export (`primaryOriginal`, `track`, `episode`), and subtitle conversion.
  - `api/router.py` — `LocalShelfAPIHandler` dispatching all 56 REST endpoints plus loopback-only `POST /api/system/shutdown`.
- **`Windows/backend/core/database.py`** composes `CatalogDatabase` from six focused repository mixins under **`Windows/backend/core/db/`**: `schema.py`, `library_repo.py`, `bird_repo.py`, `curation_repo.py`, `media_ops_repo.py`, and `backup_health_repo.py`.

### 2.2 BioCLIP 2+++ Hardware AI Bird Recognition
- **Backbone**: Imageomics BioCLIP 2 (ViT-L/14) exported to ONNX (opset 17, dynamic batch size) with a Windows WMI guard (`platform._wmi = None`) for Python 3.13/3.14 startup safety.
- **Execution Providers & Thread Safety**: `DmlExecutionProvider` (DirectX 12 GPU), `CUDAExecutionProvider`, and `CPUExecutionProvider` fallback. All ONNX session runs and prototype updates are serialized by an internal `RLock`, and DirectML sessions configure `enable_mem_pattern = False` + `ORT_SEQUENTIAL` for deterministic GPU safety.
- **Multi-Bird & Distant-Bird Localization**:
  - Built-in `deep` mode executes a 14-view 3×3 overlapping spatial pyramid + NMS + Stage-2 iterative saliency refinement (re-sorted by refined peak cosine, up to 6 birds per frame).
  - Optional Stage-1 plug-in: placing a YOLOv8/YOLOv11/MegaDetector ONNX model at `Windows/backend/models/bird_detector.onnx` activates pure-NumPy two-stage tight-box detection (up to 8 birds per frame) before BioCLIP 2 classification.
- **Presence Gate, Honest Uncertainty & Few-Shot Adaptation**:
  - Peak-cosine gate (`peakCosine >= 0.70`) rejects non-bird scenes; 4-tier taxonomic fallback (`SPECIES_CANDIDATE` → `GENUS_CANDIDATE` → `FAMILY_CANDIDATE` → `UNIDENTIFIED_BIRD`) pairs with look-alike margin alerts and geo-temporal migration/protection advisories.
  - Offline Few-Shot Personal Prototype Adaptation blends confirmed 768-dim L2 centroids (`alpha <= 0.10`) per confirmed photo; deleting or dismissing an observation clears its confirmed embedding flag and refreshes prototypes immediately.
- **Smart Telephoto Pre-Filter & Standard Exports**:
  - Filters batch scans by EXIF focal length (`≥100/200/400mm`), camera, lens, year, or folder with resumable `bird_analysis_log` checkpointing.
  - Exports **China BirdReport (`birdreport.cn`) UTF-8 BOM CSV**, **19-column eBird Record Format CSV**, **Excel UTF-8 BOM CSV**, and **JSON**.

### 2.3 Scale, Concurrency & Security / ADR-001 Hardening
- **Zero-Copy Pagination & Versioned Hot Caches**: `get_payloads_readonly()`, version-cached lookup maps (`bird`, `curation`, `collection`, `playback`, `summary`), and background startup pre-warming keep warm pagination and facet queries in single-digit milliseconds across large catalogs.
- **Atomic SQLite Discipline & Incremental Rescan**: `WAL` mode + `PRAGMA busy_timeout = 10000`; `set_curation()` runs atomic locked read-modify-write; `batch_curate()` commits in a single transaction; `dir_scan_cache` skips unchanged directories while automatically falling back to full rebuild if deleted directories affect series/albums or legacy rows lack `dir_path`.
- **ADR-001 Read-Only Enforcement**:
  - Source disks and NAS shares are strictly read-only. Both `HardwareTranscoder._validate_output_dir()` and OS action containment resolve symlinks/junctions with `os.path.realpath()`.
  - `POST /api/system/open` enforces a strict media/document extension allowlist (blocking executables/scripts).
  - `MediaParser` enforces case-insensitive DTD/ENTITY refusal (ADR-003) and a 25 MB text read cap.
  - `extract_embedded_jpeg()` uses zero-copy `mmap` slicing for large RAW previews; `extract_embedded_subtitle_vtt()` and `make_thumbnail()` write atomically via temp files + `os.replace()`.
- **Online Backup & Integrity-Checked Live Restore**: Uses `sqlite3.Connection.backup()` with unique temp files, a 4 GiB uncompressed zip-bomb guard, `PRAGMA integrity_check`, schema verification, automatic `localshelf_pre_restore_*.zip` safety snapshots, and `409 Conflict` protection while scans or batch jobs are active.

---

## 3. Frontend & Desktop Shell Architecture

### 3.1 Obsidian Darkroom Design System & Studio Decomposition
- **Semantic Tokens (`Windows/frontend/src/index.css`, `Windows/tailwind.config.js`)**: Unified 5-tier darkroom elevation ladder (`--ls-bg-canvas` through `--ls-bg-inset`), 3-tier borders, WCAG AA+ ink scale, restrained dual accents (`--ls-accent` sky + `--ls-bio` emerald for AI/safety), tabular-nums telemetry, `:focus-visible`, and `prefers-reduced-motion`.
- **Shared Foundation**:
  - `src/types/` (`library`, `media`, `photo`, `bird`, `storage`) and `src/api.ts` (`ApiError`, `AbortSignal` support, `corsThumbUrl`, `revealInExplorer`, `openExternalMedia`).
  - `src/hooks/` (`FacetsProvider`/`useFacets` invalidated on library updates, cached `useExternalPlayers`).
  - `src/components/ui/` — 12 shared primitives (`StudioHeader`, `Panel`, `Button`, `Badge`/`ProtectionBadge`, `FilterPill`/`SegmentedControl`, `Toolbar`/`SearchInput`/`SelectField`, `Modal`, `ConfirmDialog`, `ToastProvider`/`useToast`, `Pagination`, `EmptyState`/`CardGridSkeleton`, `KpiCard`).
- **Unified Shell (`src/components/shell/`)**: Single collapsible `w-60` `SidebarNav`, 48px `AppHeader` with breadcrumb and Spotlight `Ctrl+K` trigger, 28px `StatusBar`, and a ref-subscribed `MiniAudioPlayer` that updates playback progress without re-rendering `App.tsx`.
- **Decomposed Lazy-Loaded Studios**:
  - `components/birds/` (`BirdPhotoPicker`, `BirdRoiCanvas` w/ Pointer Events, `BirdResultPanel`, `BirdLifeListTab`, `BirdBatchTab`)
  - `components/photobook/` (`RgbHistogram`, `CollectionsAndMemoriesBar`, `PhotoFilterToolbar`, `PhotoGrid`, `PhotoLoupeModal`)
  - `components/map/` (`MapToolbar`, `MapClusterInspector`, `MapPhotoPreviewModal`) + Leaflet multi-CRS engine (`Google`, `Baidu EPSG:BD09MC`, `Gaode GCJ-02`, `CartoDB Dark`) + offline reverse geocoder
  - `components/cinema/` (`FilmDetailModal`), `components/music/` (`AudioSpectrumCanvas` zero-rerender HiDPI canvas), and `components/drives/` (`LibraryRootsSection`, `LibraryHealthSection`, `DuplicateAndSimilarSection`, `BackupAndDrivesSection`)

### 3.2 Electron 33 Hardening (`Windows/electron/main.cjs`)
- Renderer runs with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, and a `will-navigate` guard blocking unintended top-level navigation.
- Single-instance lock (`app.requestSingleInstanceLock()`) prevents competing desktop processes from conflicting on port `48201`.
- Backend stdout/stderr streams to a rolling 2 MB `%LOCALAPPDATA%\LocalShelfCatalog\logs\backend.log` and captures a recent output tail for startup error dialogs.
- Graceful `before-quit` lifecycle sends `POST /api/system/shutdown` (canceling workers, stopping active FFmpeg processes, and running SQLite `PRAGMA wal_checkpoint(TRUNCATE)`) with a Windows `taskkill /PID /T /F` process-tree fallback.

---

## 4. Testing, CI & Repository Hygiene

- **Dual Automated Backend Test Suite** (strictly isolated via `LOCALSHELF_CATALOG_DIR` / `tempfile.mkdtemp()`):
  - `Windows/backend/tests/test_unit_core.py` — 21 fast zero-ONNX unit & security regression tests (<2s, runs on every push/PR in GitHub Actions CI without the 1.16 GB ONNX file).
  - `Windows/backend/tests/test_localshelf.py` — 12 end-to-end integration tests covering 325-species taxonomy, 17/17 BioCLIP 2 bird fixtures, deep multi-bird detection, burst consensus, few-shot adaptation, FFmpeg transcoding, incremental rescan, backup/restore, and embedded MKV subtitle indexing.
- **Single-Source Fixtures & Packaging**: Sample regression fixtures live solely in `Windows/backend/fixtures/` (removing the previous duplicate `Windows/frontend/public/fixtures/` copy) and Windows installer packaging is standardized on `Scripts/package_windows.py` + `Scripts/build_python_runtime.py`.
