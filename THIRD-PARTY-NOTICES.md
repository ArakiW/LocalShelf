# Third-Party Notices & Attributions

LocalShelf builds on the following open-source software, AI models, and scientific references. Each component remains subject to its respective license.

## AI Model & Scientific References

- **BioCLIP 2 (ViT-L/14)** — Imageomics Institute (`imageomics/bioclip-2` on Hugging Face). Used via ONNX visual encoder export (`Windows/backend/models/export_onnx.py`) and pre-computed East Asia 325-species prototype embeddings. Please consult the upstream Imageomics BioCLIP 2 model card and license terms when redistributing or deriving from model weights.
- **Avian Taxonomy & Conservation Status** — East Asian 325-species metadata (`Windows/backend/models/east_asia_325_taxonomy.json`) references IOC World Bird List nomenclature and the 2021 List of Key Protected Wild Animals in China (《国家重点保护野生动物名录》).

## Backend & Runtime Components

- **ONNX Runtime / ONNX Runtime DirectML** — MIT License (Microsoft)
- **NumPy** — BSD-3-Clause License
- **Pillow** — HPND / MIT-CMU License
- **pillow-heif** — Apache-2.0 / BSD-3-Clause (libheif LGPL-3.0)
- **Mutagen** — GPL-2.0-or-later (used as an external Python runtime dependency for audio tag reading)
- **FFmpeg / FFprobe** — LGPL-2.1+ / GPL-2.0+ (invoked as external user-installed CLI tools; not bundled in source)
- **SQLite 3 (with FTS5)** — Public Domain

## Frontend & Desktop Components

- **Electron** — MIT License
- **React & React DOM** — MIT License
- **TypeScript** — Apache-2.0 License
- **Vite** — MIT License
- **Tailwind CSS** — MIT License
- **Lucide Icons (`lucide-react`)** — ISC License
- **Leaflet** — BSD-2-Clause License

## Map Tile Providers (Online Layer Optional)

The Travel & Birding Map uses Leaflet to load optional external map tiles directly from public tile endpoints (Google Maps, Baidu Maps, Gaode/Amap, and CartoDB) when an internet connection is available. Offline reverse geocoding (`Windows/backend/core/geocoder.py`) runs 100% locally with zero network requests. Tile usage is subject to each provider's terms of service.
