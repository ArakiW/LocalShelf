# LocalShelf Windows REST API Reference (v1.4.0)

The backend (`backend/server.py`, Python stdlib HTTP server) listens strictly on `http://127.0.0.1:48201`. Requests with a foreign `Origin` header are rejected with `403`. Errors return `{"error": "..."}` with 4xx/5xx status codes.

**ADR-001**: The backend never writes to source library folders. The SQLite catalog, thumbnails, subtitle cache, online ZIP backups, uploaded images, collection copies, and transcoded exports live exclusively in `%LOCALAPPDATA%\LocalShelfCatalog` (overridable via `LOCALSHELF_CATALOG_DIR` for testing).

---

### 1. Engine Status, Backups & System Actions
- **`GET /api/status`**: Engine version (`1.4.0`), active ONNX provider, `birdDetectorMode` / `hasExternalDetector`, vocabulary size (`325`), presence gate threshold (`0.70`), FFmpeg & GPU transcode backend (`NVIDIA NVENC` / `Intel QSV` / `AMD AMF` / `CPU`), scan status, roots count, and `birdSummary` (`totalObservations`, `confirmedObservations`, `uniqueSpecies`, `personalPrototypeSpecies`).
- **`GET /api/catalog/backups`**: Lists timestamped SQLite snapshot `.zip` backups in `%LOCALAPPDATA%\LocalShelfCatalog\backups`.
- **`POST /api/catalog/backup`**: Creates a hot online SQLite backup (`sqlite3.Connection.backup()`) compressed to a timestamped `.zip` archive without interrupting active reads.
- **`POST /api/catalog/restore`** `{"filename": "localshelf_backup_....zip"}`: Integrity-checks the archive, automatically saves a `localshelf_pre_restore_*.zip` rollback snapshot, restores live via `sqlite3.Connection.backup()`, refreshes personal bird prototypes, and invalidates all hot caches.
- **`GET /api/system/players`**: Auto-detected external media players (`mpv`, `VLC`, `PotPlayer`, `MPC-HC`, `Windows Default App`).
- **`POST /api/system/reveal`** `{"resourceId" | "path"}`: Opens Windows Explorer highlighting the file/folder (strictly validated against registered roots & catalog paths; outside paths return `403`).
- **`POST /api/system/open`** `{"resourceId" | "path", "player": "default|mpv|vlc|potplayer|mpc", "startSeconds": 0}`: Launches a catalog-registered file in an external player with optional seek timestamp.
- **`POST /api/cache/clear-thumbs`**: Clears cached JPEG thumbnails in the catalog directory.

### 2. Drives, Library Roots, Incremental Rescan, Health & Similarity Audits
- **`GET /api/drives`**: Available Windows drive letters, filesystems, and capacities.
- **`GET /api/roots`**, **`POST /api/roots`** `{"path"}`, **`DELETE /api/roots?id={rootId}`**, **`POST /api/roots/rescan`** `{"id": "<rootId>|all", "forceFull": false}` (defaults to directory-mtime incremental fast sync; pass `forceFull: true` for a full re-walk), **`GET /api/scan/status`**.
- **`GET /api/library/health`**: Storage breakdown by media kind, top cameras & lenses, RAW-paired count, bird species/observation counts, curation counts, and thumbnail cache footprint.
- **`GET /api/library/duplicates?limit=60`**: Read-only byte-exact duplicate file finder across roots (matches by byte size + head/mid/tail SHA-256).
- **`GET /api/library/similar-photos?maxHamming=6&maxScan=500&folder=&limit=40`**: Perceptual 64-bit dHash visual near-duplicate & burst cluster finder with cached hashes in SQLite and Laplacian focus sharpness keeper ranking (`isSharpest: true`).

### 3. Scalable Paginated Library, Timeline, Memories & Real Map
- **`GET /api/library`**: Overview summary (`counts`, `sampleCategories`, `travelPins`, `birdTravelPins`, full-library `creators` with real work metadata, full-library `quotes`, `transcodePresets`, `networkServers`).
- **`GET /api/facets`**: Version-cached distinct folders, roots, offline-geocoded `photoCities`, cameras, lenses, years, `telephoto100Count`, `telephoto200Count`, bird species, film containers/qualities/movie-vs-clip counts, and music genres/formats.
- **`GET /api/map/points`**: Exact WGS-84 GPS photo records enriched with offline reverse-geocoded `cityZH`, `regionZH`, `countryZH`, `placeZH`, `flag`, and `isWetland`, plus `countriesCount`, `citiesCount`, `wetlandsCount`, and filters (`birdsOnly`, `species`, `year`, `cityZH`, `countryZH`, `folder`, `favorite`, `q`).
- **`GET /api/map/export?format=gpx|kml`**: Downloads the filtered travel/birding track and waypoints as standard GPX 1.1 or Google Earth KML XML.
- **`GET /api/photos`**: Zero-copy 70k+ paginated & filtered photos (`q`, `folder`, `rootId`, `camera`, `lens`, `year`, `month`, `cityZH`, `minFocalLength`, `species`, `hasRaw`, `hasBird`, `confirmedOnly`, `unanalyzedOnly`, `hasGps`, `favorite`, `burstOnly`, `burstGroupId`, `collectionId`, `minRating`, `sort`, `page`, `pageSize`), including `collectionIds`, `protectionLevel`, and `protectionZH`.
- **`GET /api/photos/timeline`**: Version-cached Year × Month photo counts across the full library (`<1ms`).
- **`GET /api/photos/on-this-day?month=&day=`**: "On This Day" (那年今日) memories grouped by historical year (automatically falls back to `±2` days if exact date has no shots).
- **`GET /api/photos/sharpness?id={resourceId}`**: Computes pure-NumPy Laplacian focus sharpness score (`0..100`) on the photo.
- **`GET /api/films`**: Paginated & filtered films (`q`, `rootId`, `folder`, `clipFilter=all|movies|clips`, `quality`, `hdr`, `container`, `playable`, `hasNfo`, `favorite`, `minRating`, `collectionId`, `sort`, `page`, `pageSize`), including `alternateEditions` and `collectionIds`.
- **`GET /api/series`** (`q`, `page`, `pageSize`): Paginated TV/anime series with per-episode `resumeTimeSeconds`.
- **`GET /api/albums`** (`q`, `genre`, `format`, `favorite`, `page`, `pageSize`): Paginated music albums.

### 4. User Curation, Batch Operations & Collections
- **`POST /api/curation`** `{"assetId", "rating": 0..5, "favorite": bool, "tags": string[], "notes": string, "watched": bool}`: Persists user curation (syncing `rating` with `film_rating`).
- **`POST /api/curation/batch`** `{"assetIds": string[], "rating"?: 0..5, "favorite"?: bool, "addTags"?: string[], "collectionId"?: string}`: Applies batch rating, favorite, tag merging, and/or collection membership across multiple selected assets.
- **`GET /api/collections`**, **`POST /api/collections`** `{"name", "description", "color"}`, **`DELETE /api/collections?id={id}`**, **`POST /api/collections/items`** `{"collectionId", "assetId", "action": "add|remove"}`.
- **`POST /api/collections/export`** `{"collectionId"}`: ADR-001 safe read-only export that copies primary originals of a collection into `%LOCALAPPDATA%\LocalShelfCatalog\exports\collection_<name>_<id>`.

### 5. Media Streaming, Probing, Embedded Subtitles & Search
- **`GET /api/media?id={resourceId}`**: Streams original media with HTTP `Range` support.
- **`GET /api/media/probe?id={resourceId}`**: Runs `ffprobe` (cached in SQLite) returning real video/audio/subtitle stream specs, HDR metadata, duration, and bitrate.
- **`GET /api/thumb?id={resourceId}&size={64..1080}`**: Cached JPEG thumbnail (photo, HEIC, RAW embedded preview, audio cover art, or `ffmpeg` video keyframe).
- **`GET /api/subtitles.vtt?id={resourceId}`**: External SRT/ASS converted to WebVTT with CJK encoding auto-detection.
- **`GET /api/subtitles/embedded.vtt?id={videoResourceId}&stream={subtitleStreamIndex}`**: Extracts embedded MKV/MP4 soft text subtitles (`subrip`/`ass`/`ssa`/`mov_text`/`webvtt`) via local `ffmpeg` and caches WebVTT in `subcache/`.
- **`POST /api/subtitles/index-embedded`** `{"assetId", "resourceId", "stream": 0}`: Extracts an embedded MKV/MP4 text subtitle track via local `ffmpeg`, parses timestamped cues, attaches representative scenes/quotes to the film, and indexes dialogue lines into FTS5 (`media_kind='quote'`) for instant Quote Studio & `Ctrl+K` Global Search.
- **`GET/POST /api/playback/state`**: Per-resource resume timestamp persistence.
- **`GET /api/search?q={query}&kind={all|film|series|photo|bird|album|quote}&limit=50`**: Bilingual CJK + Latin FTS5 search across media, all indexed SRT/ASS subtitle lines (enriched with `resourceId` & `playable`), 325-species bird observations, and user tags/notes.

### 6. BioCLIP 2+++ Bird Recognition
- **`GET /api/birds/taxonomy?q=&family=&protection={CN-I|CN-II|LC}&limit=325`**: Searchable 325-species East Asian avian taxonomy dictionary (Chinese, English, Latin, Family, Order, China National Protection Level, Ecological Guild, Aliases).
- **`POST /api/analyze/bird`**:
  ```json
  {
    "assetId": "photo_...",
    "mode": "smart",
    "crop": { "x": 0.2, "y": 0.15, "w": 0.4, "h": 0.45 },
    "usePersonalPrototypes": true,
    "bypassGate": false
  }
  ```
  Accepts `assetId`, `resourceId`, `imagePath`, or `imageBase64`. `mode` is `"smart"`, `"deep"` (14-view 3×3 spatial pyramid + Stage-2 iterative saliency refinement + NMS multi-bird `detections`), `"fast"`, or `"diagnostic"`. Persists a 768-dim L2 visual embedding and returns `emittedState`, `confidenceTier`, `lookAlikeAlert`, `geoTemporalAdvisory`, `detectedCrop`, `detections`, `sharpnessScore`, `protectionLevel`, `protectionZH`, `guildZH`, `personalPrototypeBoosted`, `peakCosine`, and Top-8 `candidates`.
- **`POST /api/analyze/bird/burst`** `{"burstGroupId" | "assetIds": string[], "usePersonalPrototypes": bool}`: Fuses up to 8 shutter-burst frames in one GPU batch, returning consensus species + per-frame `sharpnessScore`, `peakCosine`, `confidence`, and `bestKeeperIndex` / `bestKeeperAssetId`.
- **`GET /api/birds/similar?assetId={id}&limit=12`**: Fast cosine visual similarity search over 768-dim bird embeddings in SQLite.
- **`POST /api/birds/confirm`** `{"assetId", "scientificName", "notes", "crop", "applyToBurst": bool, "notABird": bool}`: Saves user confirmation, marks visual embeddings confirmed, and immediately refreshes offline Few-Shot Personal Prototypes (`personalPrototypeSpecies`).
- **`GET /api/birds/observations?q=&species=&family=&confirmedOnly=&limit=300`** & **`DELETE /api/birds/observations?id={obsId}`**.
- **`GET /api/birds/checklist`**: Ornithological Life List (unique species with protection level & ecological guild, sightings, confirmed counts, family breakdown, sample thumbnails).
- **`GET /api/birds/export?format=csv|ebird|birdreport|json`**: Downloads Excel UTF-8 BOM CSV, standard 19-column **eBird Record Format CSV** (`format=ebird`), **China BirdReport (`birdreport.cn`) UTF-8 BOM CSV** (`format=birdreport`), or JSON bird observation log.
- **`GET /api/birds/batch/preview?minFocalLength=&camera=&lens=&year=&rootId=&folder=&reanalyze=`**: Live count of matching candidates (`matchingCount`), already-analyzed resumable checkpoint skips (`alreadyAnalyzedCount`), and total skipped photos (`skippedCount`) before starting a batch scan.
- **`POST /api/birds/batch`** `{"reanalyze": bool, "mode": "fast|smart", "minFocalLength": number, "camera": ..., "lens": ..., "year": ..., "rootId": ..., "folder": ...}` & **`GET /api/birds/batch`**: GPU-batched whole-library or EXIF-scoped bird scanner with live `photosPerSec`, `etaSeconds`, `recentFinds`, and automatic visual embedding storage.

### 7. Real Hardware FFmpeg Transcoder
- **`GET /api/transcode/capabilities`**, **`GET /api/transcode/presets`**, **`GET /api/transcode/jobs`**.
- **`POST /api/transcode/jobs`** `{"resourceId" | "sourcePath", "presetId", "title", "outputDir"}`: Enqueues a real FFmpeg job (rejects `outputDir` inside any read-only library root with `400`).
- **`POST /api/transcode/jobs/cancel`** `{"id"}` & **`DELETE /api/transcode/jobs?id={id}`**.

### 8. Private Cloud & Network Nodes
- **`GET /api/network`**, **`POST /api/network`** `{"type": "immich|smb|webdav|feiniu", "name", "url", "apiKey"}`, **`DELETE /api/network?id={id}`**.
- **`POST /api/network/test`** `{"id"}` or `{"type", "url", "apiKey"}`: Real connectivity, latency, and Immich API / SMB share probe.
