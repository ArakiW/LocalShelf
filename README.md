# LocalShelf — Windows 本地影音、摄影与东亚 AI 观鸟工作台

[![Ko-fi](https://img.shields.io/badge/Ko--fi-请我喝冰可乐%20%7C%20Buy%20me%20a%20Cold%20Cola-FF5E5B?style=for-the-badge&logo=ko-fi&logoColor=white)](https://ko-fi.com/arakiw)

**简体中文** | [English](README_EN.md)

**LocalShelf** 是一款专为 Windows 10 / 11 (x64) 打造的**高性能、全离线、严格只读（ADR-001）**个人本地媒体与 AI 观鸟桌面工作台。面向拥有 **数万张 RAW/HEIC 照片、数千部 4K/HDR 电影与番剧、无损黑胶专辑** 的本地磁盘与 NAS 玩家，内置基于 **Imageomics BioCLIP 2 (ViT-L/14) + DirectML GPU** 的东亚 325 种鸟类离线识别引擎。

> **隐私与只读承诺（ADR-001）**：LocalShelf 绝不向您的源媒体硬盘或 NAS 共享目录写入任何缩略图、数据库或转码产物，绝不删除或修改原始文件。所有 SQLite 索引、缩略图缓存、抽取字幕、影集安全副本与热备份快照均严格隔离存放于 `%LOCALAPPDATA%\LocalShelfCatalog`。
>
> **大模型文件说明**：本 Git 仓库仅包含完整开源代码与东亚 325 种鸟类原型矩阵；1.16 GB 的 `bioclip2_vit_l14.onnx` 视觉模型文件托管于 [GitHub Releases (`v1.4.0`)](https://github.com/ArakiW/LocalShelf/releases/tag/v1.4.0)，可通过一行命令自动下载或从 Hugging Face 自行导出。

![Platform](https://img.shields.io/badge/platform-Windows%2010%20%2F%2011%20x64-0078D6)
![Version](https://img.shields.io/badge/version-v1.4.0-brightgreen)
![AI](https://img.shields.io/badge/AI-BioCLIP%202%20ONNX%20DirectML-10b981)
![Storage](https://img.shields.io/badge/storage-ADR--001%20Read--Only-success)
![License](https://img.shields.io/badge/license-MIT-blue)

---

## 核心特性一览（11 大工坊）

| 模块 / 工坊 | 核心能力与亮点 |
|---|---|
| **BioCLIP 2+++ 东亚鸟类 AI 识别工坊** | ✅ 内置完整 **325 种东亚鸟类**标准分类名录（中/英/拉丁学名、56 科 17 目、**中国 2021 国家重点保护等级 9 种一级 / 51 种二级**、生态型）；DirectML / CUDA / CPU 硬件加速；4 种推理模式（`smart` / `deep` 14 视图 3×3 多鸟定位+二阶段细裁剪 / `fast` GPU 批扫 / `diagnostic`）；支持即插即用 `bird_detector.onnx` 两阶段检测器；**长焦焦距（≥100/200/400mm）/机身/镜头智能批扫预筛 + 断点续扫**；高速连拍多帧合焦联合识别；**离线少样本个人原型自学习**；768D 相似羽色以图搜鸟；时空迁徙/罕见度提示；支持导出 **中国观鸟记录中心 (`birdreport.cn`) CSV、19 列标准 eBird CSV、Excel UTF-8 CSV、JSON** |
| **个人相册 & RAW 摄影工坊** | ✅ 针对 **70,000+ 照片库**优化的零拷贝服务端分页与版本化热缓存（热态翻页 ~4 ms）；原生 **HEIC/HEIF** 与 **RAW（ARW/DNG/CR3/NEF/ORF/RW2/RAF）** 配对与 EXIF 提取；**年×月时间轴滑块**与**「那年今日」历史回忆条**（点击缩略图直开 100% 放大灯箱）；实时 HTML5 Canvas **RGB 曝光直方图 + 拉普拉斯合焦锐度仪**；自定义影集、多选批量评星/标签、ADR-001 安全副本导出 |
| **真实旅行与观鸟足迹地图** | ✅ 基于 Leaflet 的真实交互式地图，支持 **Google 卫星/道路/地形、百度地图（`EPSG:BD09MC` 椭球墨卡托 + BD-09）、高德地图（GCJ-02）、CartoDB Dark** 一键切换与自动中国坐标纠偏；**100% 离线中文逆地理编码**（~180 个中国城市 + 39 处东亚观鸟湿地/自然保护区 + 75 个国际旅行枢纽）；旅行护照统计（已点亮 X 国 Y 城）、时间线轨迹连线、**GPX 1.1 / Google Earth KML 轨迹导出** |
| **电影原盘 & 动漫追番工坊** | ✅ 智能区分电影原盘与相机素材（`DSC*` / `DJI_*`）、同片多版本剪辑分组、Kodi `.nfo` 解析、`ffmpeg` 视频关键帧封面与 `ffprobe` 实时流规格探测；**MKV/MP4 内封软字幕实时转 WebVTT 网页播放**及**一键抽取入库 FTS5 全局台词检索**；联动 `mpv` / `VLC` / `PotPlayer` / `MPC-HC` 精确时间点外置起播 |
| **台词原声金句 & 影视知识图谱** | ✅ 基于 SQLite FTS5 中英双语全文检索引擎，检索全库外挂及内封字幕台词、一键导出 **1080×1350 金句海报 PNG**；交互式 SVG 导演/制作公司与本地全库影片关系拓扑图谱 |
| **黑胶母带与无损音乐工坊** | ✅ 支持 FLAC / ALAC / WAV / OPUS / MP3 专辑解析与封面提取、HiDPI Canvas 零重绘 Web Audio API 实时频谱可视化，以及**基于 ref 订阅、零主壳重渲染的跨工坊底部迷你播放器** |
| **FFmpeg 硬件转码 & 私有云节点** | ✅ 自动探测 **NVIDIA NVENC / Intel QSV / AMD AMF** 硬件编码，实时进度/FPS/ETA，严格禁止向源媒体目录及软链接/目录联接目标输出；支持 **Immich / SMB / WebDAV（含 Basic Auth）/ 飞牛 NAS** 节点延迟与连通性检测 |
| **硬盘仓、视觉相似择优与在线备份恢复** | ✅ **目录时间戳增量快扫**（大库日常刷新秒级跳过未变目录，自动识别剧集/专辑目录变更）；SHA-256 精确重复文件只读体检；**64 位感知 dHash 视觉相似照片聚合 + 拉普拉斯锐度自动评选最清晰原片**；**SQLite 在线热备份 ZIP 与完整性校验热恢复**（恢复前自动创建应急回滚快照，内置压缩包大小上限保护） |

---

## 架构与安全亮点（v1.4.x 模块化重构）

- **后端模块化分层**：
  - `Windows/backend/core/db/`：将原单体 SQLite 目录层拆分为 `schema`、`library_repo`、`bird_repo`、`curation_repo`、`media_ops_repo`、`backup_health_repo` 六个高内聚仓储模块（保留 `core/database.py` 兼容门面），引入版本化热缓存、单事务批量整理、原子锁保护与 `PRAGMA wal_checkpoint(TRUNCATE)` 优雅关闭。
  - `Windows/backend/api/`：将 HTTP 引擎拆分为 `state`、`http_utils`、`catalog_queries`、`geo_service`、`bird_service`、`media_system_service`、`router` 七个模块（保留 `server.py` 兼容入口与全部 56 个 REST 接口），新增 `Host`/`Origin` 防 DNS 重绑定校验、`realpath` ADR-001 路径隔离、外置打开媒体扩展名白名单与 `POST /api/system/shutdown` 优雅退出接口。
  - **AI 引擎与 Electron 加固**：`bioclip2_onnx.py` 内置 `RLock` 推理锁与 DirectML `enable_mem_pattern=False` / `ORT_SEQUENTIAL` 保护；Electron 主进程启用 `sandbox: true`、`will-navigate` 防误拖放跳转、单实例锁、滚动日志 `backend.log` 与 `taskkill /T /F` 进程树清理。
- **前端 Obsidian Darkroom 统一设计体系**：
  - 抽取统一语义变量与 12 个共享 UI 基础组件（`src/components/ui/`）、集中类型与缓存 Hooks（`src/types/`、`src/hooks/`）、单一 `w-60` 侧边栏与 48px/28px 顶底栏壳层（`src/components/shell/`），并将鸟类、相册、地图、影院、音乐与存储等大型工坊拆分为高内聚子组件目录，全面消除 `window.confirm` 与重复网络请求。

---

## 大规模本地媒体库性能参考

针对包含数万张 RAW/HEIC 照片、数千部高清视频与无损专辑的大型本地媒体库（Windows 11 + DirectML）：

| 接口 / 场景 | 实测耗时 / 指标 |
|---|---|
| `GET /api/photos?page=1&pageSize=60`（大库热态分页） | **~4 ms**（零拷贝缓存 + 单页按需装配） |
| `GET /api/facets`（全库机身/镜头/城市/年份统计） | **~3 ms**（版本化热缓存） |
| `GET /api/photos/timeline`（跨多年按月统计） | **~2 ms** |
| `GET /api/birds/batch/preview?minFocalLength=200` | **<50 ms**（自动锁定长焦观鸟照片，跳过非长焦广角照） |
| Vite 生产构建（`React.lazy()` 11 工坊按需拆包） | 主入口 **~260 kB 级**，0 个大包告警 |
| 双层自动化测试套件（`test_unit_core.py` + `test_localshelf.py`） | **21 项零 ONNX 单元/安全回归（<2s，已接入 CI）+ 12 项完整端到端测试** |

---

## 快速开始

### 环境要求
- **操作系统**：Windows 10 (Build 19041+) / Windows 11 64 位
- **Node.js**：≥ 18.x
- **Python**：≥ 3.10（推荐 3.11 – 3.14），安装依赖：
  ```powershell
  pip install onnxruntime-directml numpy pillow pillow-heif mutagen
  ```
- **可选（强烈推荐）**：将 `ffmpeg` 与 `ffprobe` 加入系统 `PATH`（用于视频封面抽取、MKV 内封字幕抽取与硬件转码）。

### 1. 克隆仓库并获取 BioCLIP 2 ONNX 模型
```powershell
git clone https://github.com/ArakiW/LocalShelf.git
cd LocalShelf

# 方式 A（推荐）：从 GitHub Releases 一键下载并校验 SHA-256（~1.16 GB）
python Scripts\download_model.py

# 方式 B：自行从 Hugging Face (imageomics/bioclip-2) 导出 ONNX（需安装 torch 与 open_clip_torch）
python Windows\backend\models\export_onnx.py
```

### 2. 启动本地开发环境
```powershell
# 安装前端与 Electron 依赖
cd Windows
npm ci

# 终端 1：启动 Python 后端引擎（仅监听 127.0.0.1:48201）
python backend\server.py 48201

# 终端 2：启动 Vite 前端开发服务（http://localhost:5173）
npm run dev

# 终端 3（可选）：启动 Electron 桌面客户端
npx electron .
```

### 3. 运行自动化测试套件
所有测试套件均自动隔离运行于临时目录（`LOCALSHELF_CATALOG_DIR`），绝不触碰用户真实的 `%LOCALAPPDATA%\LocalShelfCatalog` 数据库：
```powershell
# 快速零 ONNX 单元与安全回归套件（21 项，<2 秒，无需大模型，已接入 GitHub Actions CI）
python Windows\backend\tests\test_unit_core.py

# 完整端到端套件（12 项，含 BioCLIP 2 实测推理、FFmpeg 转码、备份恢复与内封字幕检索）
python Windows\backend\tests\test_localshelf.py
```

### 4. 命令行无头识鸟（CLI）
```powershell
python Windows\backend\cli.py --analyze-bird-image Windows\backend\fixtures\ICE_9576.jpg --mode smart
```

### 5. 打包 Windows 独立安装包（NSIS）
```powershell
python Scripts\package_windows.py
```
构建产物位于 `Dist/windows/LocalShelf-1.4.0-Windows-FullSize-Setup-x64.exe`（内置私有 Python 运行时与 BioCLIP 2 模型，终端用户无需预装 Python）。详见 [Windows/DEPLOYMENT_GUIDE.md](Windows/DEPLOYMENT_GUIDE.md)。

---

## 可选：接入两阶段离线鸟类检测器

若您经常拍摄**画面占比 <5% 的极远小鸟**或**同框 5–8 只混群水鸟**，可将任意标准 YOLOv8 / YOLOv11（COCO 80 类，自动取 `class 14: bird`）或单类鸟类/MegaDetector ONNX 模型放置于：
```text
Windows/backend/models/bird_detector.onnx
```
重启后端后，`deep` 模式会自动激活「Stage-1 检测器紧致框 → Stage-2 BioCLIP 2 分类」管线，无需安装额外 Python 依赖。

---

## 项目结构

```text
LocalShelf/
├── README.md                              # 简体中文主页
├── README_EN.md                           # English README
├── LICENSE                                # MIT 开源协议
├── THIRD-PARTY-NOTICES.md                 # 第三方依赖与模型致谢
├── Scripts/
│   ├── download_model.py                  # 一键下载并校验 BioCLIP 2 ONNX 模型
│   ├── build_python_runtime.py            # 构建 Windows 嵌入式私有 Python 运行时
│   └── package_windows.py                 # 一键构建 NSIS 安装包与 SHA256SUMS
└── Windows/
    ├── ARCHITECTURE.md                    # 系统架构与子系统设计说明
    ├── API_REFERENCE.md                   # 完整本地 REST API 文档 (v1.4.0)
    ├── DEPLOYMENT_GUIDE.md                # 打包与硬件配置指南
    ├── electron/                          # Electron 33 桌面主进程（sandbox:true、单实例锁、优雅关闭）
    ├── frontend/                          # React 19 + TypeScript + Obsidian Darkroom 设计体系
    │   └── src/
    │       ├── types/ & hooks/            # 共享领域类型与版本化缓存 Hooks
    │       ├── components/ui/ & shell/    # 12 个共享 UI 基础组件与统一壳层导航
    │       └── components/{birds,photobook,map,cinema,music,drives}/ # 模块化子工坊组件
    └── backend/
        ├── server.py                      # 兼容门面与 CLI 启动入口
        ├── api/                           # 模块化 HTTP 路由、查询、地理、观鸟与系统服务层
        ├── cli.py                         # 命令行观鸟识别工具
        ├── core/                          # 增量扫描、离线逆地理、dHash、FFmpeg 转码与 core/db/ 仓储层
        ├── fixtures/                      # 单一来源的端到端回归测试样本（无前端冗余副本）
        ├── models/                        # BioCLIP 2+++ ONNX 引擎与东亚 325 种鸟类分类库
        └── tests/                         # 21 项零 ONNX 单元测试 + 12 项端到端测试套件
```

---

## 延伸文档

- [系统架构说明 (ARCHITECTURE.md)](Windows/ARCHITECTURE.md)
- [本地 REST API 参考 (API_REFERENCE.md)](Windows/API_REFERENCE.md)
- [打包与部署指南 (DEPLOYMENT_GUIDE.md)](Windows/DEPLOYMENT_GUIDE.md)
- [第三方组件与模型声明 (THIRD-PARTY-NOTICES.md)](THIRD-PARTY-NOTICES.md)

---

## 开源许可

本项目代码基于 [MIT License](LICENSE) 开源；BioCLIP 2 预训练模型权重及相关第三方组件遵循各自上游协议，详见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
