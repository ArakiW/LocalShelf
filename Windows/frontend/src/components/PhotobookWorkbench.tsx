import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera, Layers, ZoomIn, ZoomOut, Info, X, MapPin, Search, Star, Heart,
  Bird, FolderOpen, ExternalLink, ChevronLeft, ChevronRight, Tag, Plus, RotateCcw,
  FolderPlus, CheckSquare, Square, Download, Trash2, Focus, BarChart3, Shield,
  Calendar, Sparkles,
} from 'lucide-react';
import { apiGet, apiSend, apiUrl, buildQuery, formatBytes } from '../api';

interface CollectionItem {
  id: string;
  name: string;
  description?: string;
  color?: string;
  itemCount: number;
}

interface PhotoItem {
  assetId: string;
  title: string;
  filename: string;
  camera: string | null;
  lens: string | null;
  iso: number | null;
  aperture: string | null;
  shutter: string | null;
  focalLength?: number | null;
  width?: number | null;
  height?: number | null;
  sizeBytes?: number | null;
  rawFilename?: string | null;
  folder?: string;
  folderPath?: string;
  lat?: number | null;
  lng?: number | null;
  takenAt?: number;
  resourceId?: string;
  thumbUrl?: string;
  isSample?: boolean;
  birdConfirmed?: boolean;
  hasRaw: boolean;
  isBurstLead: boolean;
  burstGroupId?: string | null;
  burstCount?: number;
  species?: string;
  speciesZH?: string;
  speciesEN?: string;
  birdFamilyZH?: string;
  protectionLevel?: string;
  protectionZH?: string;
  confidence?: number;
  userRating?: number;
  favorite?: boolean;
  tags?: string[];
  notes?: string;
  collectionIds?: string[];
  url: string;
}

interface Props {
  photos?: PhotoItem[];
  onIdentifyBird?: (assetId: string) => void;
  onLibraryChanged?: () => void;
}

/** Real-time HTML5 Canvas RGB & Luminance Exposure Histogram */
const RgbHistogram: React.FC<{ imageUrl: string }> = ({ imageUrl }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setReady(false);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const cv = canvasRef.current;
      if (!cv) return;
      const off = document.createElement('canvas');
      const w = 160;
      const h = Math.max(40, Math.round((img.naturalHeight / Math.max(1, img.naturalWidth)) * w));
      off.width = w;
      off.height = h;
      const octx = off.getContext('2d');
      if (!octx) return;
      octx.drawImage(img, 0, 0, w, h);
      let data: Uint8ClampedArray;
      try {
        data = octx.getImageData(0, 0, w, h).data;
      } catch {
        return;
      }
      const bins = 64;
      const rH = new Float32Array(bins);
      const gH = new Float32Array(bins);
      const bH = new Float32Array(bins);
      const lH = new Float32Array(bins);
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const l = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
        rH[r >> 2] += 1;
        gH[g >> 2] += 1;
        bH[b >> 2] += 1;
        lH[l >> 2] += 1;
      }
      let peak = 1;
      for (let i = 1; i < bins - 1; i++) {
        peak = Math.max(peak, rH[i], gH[i], bH[i], lH[i]);
      }
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      const cw = cv.width;
      const ch = cv.height;
      ctx.clearRect(0, 0, cw, ch);
      // subtle grid lines
      ctx.strokeStyle = 'rgba(148,163,184,0.12)';
      ctx.lineWidth = 1;
      for (let gx = 1; gx < 4; gx++) {
        ctx.beginPath();
        ctx.moveTo((cw * gx) / 4, 0);
        ctx.lineTo((cw * gx) / 4, ch);
        ctx.stroke();
      }
      const drawChannel = (hist: Float32Array, fill: string, stroke: string) => {
        ctx.beginPath();
        ctx.moveTo(0, ch);
        for (let i = 0; i < bins; i++) {
          const x = (i / (bins - 1)) * cw;
          const y = ch - Math.min(1, hist[i] / peak) * (ch - 4);
          ctx.lineTo(x, y);
        }
        ctx.lineTo(cw, ch);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      };
      ctx.globalCompositeOperation = 'lighter';
      drawChannel(rH, 'rgba(244,63,94,0.28)', 'rgba(251,113,133,0.85)');
      drawChannel(gH, 'rgba(16,185,129,0.28)', 'rgba(52,211,153,0.85)');
      drawChannel(bH, 'rgba(56,189,248,0.28)', 'rgba(56,189,248,0.85)');
      ctx.globalCompositeOperation = 'source-over';
      drawChannel(lH, 'rgba(255,255,255,0.08)', 'rgba(226,232,240,0.45)');
      setReady(true);
    };
    img.src = imageUrl;
  }, [imageUrl]);

  return (
    <div className="relative h-16 w-full rounded-lg bg-slate-950 border border-slate-800/80 overflow-hidden">
      <canvas ref={canvasRef} width={256} height={64} className="w-full h-full block" />
      {!ready && (
        <div className="absolute inset-0 flex items-center justify-center text-[10px] text-slate-600">
          计算 RGB 直方图...
        </div>
      )}
    </div>
  );
};

export const PhotobookWorkbench: React.FC<Props> = ({ onIdentifyBird, onLibraryChanged }) => {
  const [items, setItems] = useState<PhotoItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);

  // Filters
  const [q, setQ] = useState('');
  const [folder, setFolder] = useState('');
  const [camera, setCamera] = useState('');
  const [lens, setLens] = useState('');
  const [year, setYear] = useState('');
  const [month, setMonth] = useState('');
  const [cityZH, setCityZH] = useState('');
  const [telephoto200, setTelephoto200] = useState(false);
  const [species, setSpecies] = useState('');
  const [hasRaw, setHasRaw] = useState(false);
  const [hasBird, setHasBird] = useState(false);
  const [hasGps, setHasGps] = useState(false);
  const [favorite, setFavorite] = useState(false);
  const [burstOnly, setBurstOnly] = useState(false);
  const [collectionId, setCollectionId] = useState('');
  const [sort, setSort] = useState('date_desc');

  // Timeline Scrubber & On This Day Memories
  const [timeline, setTimeline] = useState<{ years: { year: string; total: number; months: { month: number; count: number }[] }[] } | null>(null);
  const [onThisDay, setOnThisDay] = useState<any>(null);
  const [showMemories, setShowMemories] = useState(true);

  // Collections & Multi-select Batch Curation
  const [collections, setCollections] = useState<CollectionItem[]>([]);
  const [showNewCol, setShowNewCol] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchTagInput, setBatchTagInput] = useState('');
  const [exportBanner, setExportBanner] = useState<{ msg: string; dir?: string } | null>(null);

  // Facets
  const [facets, setFacets] = useState<any>({});

  // Lightbox & 100% Interactive Pan/Zoom Loupe
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [pinnedPhoto, setPinnedPhoto] = useState<PhotoItem | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 50, y: 50 });
  const [burstSiblings, setBurstSiblings] = useState<PhotoItem[]>([]);
  const [sharpnessScore, setSharpnessScore] = useState<number | null>(null);
  const [newTag, setNewTag] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const [statusToast, setStatusToast] = useState<string | null>(null);

  const activePhoto = pinnedPhoto || (activeIdx !== null ? items[activeIdx] || null : null);
  const closeLightbox = () => {
    setActiveIdx(null);
    setPinnedPhoto(null);
  };

  const loadFacets = useCallback(() => {
    apiGet<any>('/api/facets').then(setFacets).catch(() => {});
  }, []);

  const loadCollections = useCallback(() => {
    apiGet<CollectionItem[]>('/api/collections').then(setCollections).catch(() => {});
  }, []);

  const loadPhotos = useCallback(() => {
    setLoading(true);
    const qs = buildQuery({
      q, folder, camera, lens, year, month, cityZH, species, collectionId,
      minFocalLength: telephoto200 ? 200 : undefined,
      hasRaw: hasRaw || undefined,
      hasBird: hasBird || undefined,
      hasGps: hasGps || undefined,
      favorite: favorite || undefined,
      burstOnly: burstOnly || undefined,
      sort,
      page,
      pageSize: 60,
    });
    apiGet<any>(`/api/photos${qs}`)
      .then((res) => {
        setItems(res.items || []);
        setTotal(res.total || 0);
        setTotalPages(res.totalPages || 1);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [q, folder, camera, lens, year, month, cityZH, telephoto200, species, collectionId, hasRaw, hasBird, hasGps, favorite, burstOnly, sort, page]);

  useEffect(() => {
    loadFacets();
    loadCollections();
    apiGet<any>('/api/photos/timeline').then(setTimeline).catch(() => {});
    apiGet<any>('/api/photos/on-this-day').then(setOnThisDay).catch(() => {});
  }, [loadFacets, loadCollections]);

  useEffect(() => {
    const t = setTimeout(loadPhotos, 120);
    return () => clearTimeout(t);
  }, [loadPhotos]);

  // Load burst siblings & Laplacian focus sharpness when opening a photo in Loupe
  useEffect(() => {
    if (!activePhoto) {
      setBurstSiblings([]);
      setSharpnessScore(null);
      return;
    }
    setNoteDraft(activePhoto.notes || '');
    setZoom(1);
    setPan({ x: 50, y: 50 });
    setSharpnessScore(null);
    if (activePhoto.resourceId) {
      apiGet<{ sharpnessScore: number }>(`/api/photos/sharpness?id=${encodeURIComponent(activePhoto.resourceId)}`)
        .then((r) => setSharpnessScore(r.sharpnessScore))
        .catch(() => {});
    }
    if (activePhoto.burstGroupId) {
      apiGet<any>(`/api/photos${buildQuery({ burstGroupId: activePhoto.burstGroupId, pageSize: 30, sort: 'date_asc' })}`)
        .then((res) => setBurstSiblings(res.items || []))
        .catch(() => setBurstSiblings([]));
    } else {
      setBurstSiblings([]);
    }
  }, [activePhoto?.assetId]);

  const updateCuration = useCallback(async (photo: PhotoItem, patch: Record<string, unknown>) => {
    try {
      const updated = await apiSend<any>('POST', '/api/curation', { assetId: photo.assetId, ...patch });
      setItems((prev) =>
        prev.map((it) =>
          it.assetId === photo.assetId
            ? {
                ...it,
                userRating: updated.rating,
                favorite: updated.favorite,
                tags: updated.tags,
                notes: updated.notes,
              }
            : it
        )
      );
      setPinnedPhoto((cur) =>
        cur && cur.assetId === photo.assetId
          ? { ...cur, userRating: updated.rating, favorite: updated.favorite, tags: updated.tags, notes: updated.notes }
          : cur
      );
      onLibraryChanged?.();
    } catch {
      /* ignore */
    }
  }, [onLibraryChanged]);

  // Keyboard navigation in Lightbox (Left/Right/Esc/F/1-5/Z)
  useEffect(() => {
    if (!activePhoto) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'TEXTAREA') return;
      if (e.key === 'Escape') { setActiveIdx(null); setPinnedPhoto(null); }
      else if (e.key === 'ArrowRight' && activeIdx !== null) { setPinnedPhoto(null); setActiveIdx((i) => (i !== null && i < items.length - 1 ? i + 1 : i)); }
      else if (e.key === 'ArrowLeft' && activeIdx !== null) { setPinnedPhoto(null); setActiveIdx((i) => (i !== null && i > 0 ? i - 1 : i)); }
      else if (e.key.toLowerCase() === 'z') setZoom((z) => (z === 1 ? 2.5 : 1));
      else if (e.key.toLowerCase() === 'f' && activePhoto) updateCuration(activePhoto, { favorite: !activePhoto.favorite });
      else if (['0', '1', '2', '3', '4', '5'].includes(e.key) && activePhoto) {
        updateCuration(activePhoto, { rating: Number(e.key) });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeIdx, items.length, activePhoto, updateCuration]);

  const resetFilters = () => {
    setQ('');
    setFolder('');
    setCamera('');
    setLens('');
    setYear('');
    setMonth('');
    setCityZH('');
    setTelephoto200(false);
    setSpecies('');
    setCollectionId('');
    setHasRaw(false);
    setHasBird(false);
    setHasGps(false);
    setFavorite(false);
    setBurstOnly(false);
    setSort('date_desc');
    setPage(1);
  };

  const createCollection = async () => {
    if (!newColName.trim()) return;
    try {
      await apiSend<CollectionItem>('POST', '/api/collections', { name: newColName.trim() });
      setNewColName('');
      setShowNewCol(false);
      loadCollections();
      setExportBanner({ msg: `已创建影集「${newColName.trim()}」，可在批量整理或放大视图中向其添加照片` });
      setTimeout(() => setExportBanner(null), 3500);
    } catch {
      /* ignore */
    }
  };

  const deleteCollection = async (cid: string) => {
    try {
      await apiSend('DELETE', `/api/collections?id=${encodeURIComponent(cid)}`);
      if (collectionId === cid) setCollectionId('');
      loadCollections();
      loadPhotos();
    } catch {
      /* ignore */
    }
  };

  const exportCollection = async (cid: string) => {
    try {
      const resp = await apiSend<any>('POST', '/api/collections/export', { collectionId: cid });
      setExportBanner({
        msg: `已安全导出影集「${resp.collectionName}」共 ${resp.exportedCount} 个文件 (${formatBytes(resp.totalBytes)})`,
        dir: resp.outputDir,
      });
    } catch (e: any) {
      setExportBanner({ msg: `导出失败: ${e.message}` });
    }
  };

  const togglePhotoCollection = async (photo: PhotoItem, cid: string) => {
    const has = (photo.collectionIds || []).includes(cid);
    try {
      await apiSend('POST', '/api/collections/items', {
        collectionId: cid,
        assetId: photo.assetId,
        action: has ? 'remove' : 'add',
      });
      setItems((prev) =>
        prev.map((it) => {
          if (it.assetId !== photo.assetId) return it;
          const next = has
            ? (it.collectionIds || []).filter((id) => id !== cid)
            : Array.from(new Set([...(it.collectionIds || []), cid]));
          return { ...it, collectionIds: next };
        })
      );
      loadCollections();
    } catch {
      /* ignore */
    }
  };

  const toggleSelectId = (aid: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(aid)) next.delete(aid);
      else next.add(aid);
      return next;
    });
  };

  const runBatchCurate = async (patch: Record<string, unknown>, label: string) => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    try {
      await apiSend('POST', '/api/curation/batch', { assetIds: ids, ...patch });
      setExportBanner({ msg: `已对 ${ids.length} 张照片完成：${label}` });
      setTimeout(() => setExportBanner(null), 3500);
      loadPhotos();
      loadCollections();
      onLibraryChanged?.();
    } catch (e: any) {
      setExportBanner({ msg: `批量操作失败: ${e.message}` });
    }
  };

  const revealPath = async (p: string) => {
    await apiSend('POST', '/api/system/reveal', { path: p }).catch(() => {});
  };

  const revealInExplorer = async (resId?: string) => {
    if (!resId) return;
    try {
      await apiSend('POST', '/api/system/reveal', { resourceId: resId });
      setStatusToast('已在资源管理器中定位源文件');
      setTimeout(() => setStatusToast(null), 2000);
    } catch (e: any) {
      setStatusToast(e.message);
    }
  };

  const openOriginal = async (resId?: string) => {
    if (!resId) return;
    try {
      await apiSend('POST', '/api/system/open', { resourceId: resId, player: 'default' });
    } catch (e: any) {
      setStatusToast(e.message);
    }
  };

  const addTag = () => {
    if (!activePhoto || !newTag.trim()) return;
    const next = Array.from(new Set([...(activePhoto.tags || []), newTag.trim()]));
    updateCuration(activePhoto, { tags: next });
    setNewTag('');
  };

  const removeTag = (tag: string) => {
    if (!activePhoto) return;
    updateCuration(activePhoto, { tags: (activePhoto.tags || []).filter((t) => t !== tag) });
  };

  const hasFilters = !!(q || folder || camera || lens || year || month || cityZH || telephoto200 || species || collectionId || hasRaw || hasBird || hasGps || favorite || burstOnly);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Camera className="w-5 h-5 text-sky-400" />
            个人相册与 RAW 摄影工坊 (Photobook &amp; RAW Workbench)
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            全库分页 · RAW+JPEG/HEIC 联合配对 · 影集与安全副本导出 · 多选批量整理 · RGB 实时直方图与合焦锐度 · 共 {total.toLocaleString()} 张
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            onClick={() => {
              setSelectMode((v) => {
                if (v) setSelectedIds(new Set());
                return !v;
              });
            }}
            className={`px-3 py-1.5 rounded-xl font-semibold border flex items-center gap-1.5 transition-colors ${
              selectMode
                ? 'bg-sky-500 text-black border-transparent'
                : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
            }`}
          >
            {selectMode ? <CheckSquare className="w-3.5 h-3.5" /> : <Square className="w-3.5 h-3.5" />}
            {selectMode ? `批量整理中 (${selectedIds.size})` : '批量整理'}
          </button>
          <select
            value={sort}
            onChange={(e) => { setSort(e.target.value); setPage(1); }}
            className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-200 focus:outline-none focus:border-sky-500"
          >
            <option value="date_desc">按拍摄时间 (最新)</option>
            <option value="date_asc">按拍摄时间 (最早)</option>
            <option value="rating_desc">按星级 / 收藏优先</option>
            <option value="confidence_desc">按鸟类识别置信度</option>
            <option value="name_asc">按文件名 A-Z</option>
          </select>
          {hasFilters && (
            <button
              onClick={resetFilters}
              className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" /> 重置筛选
            </button>
          )}
        </div>
      </div>

      {/* Collections / Smart Albums Strip */}
      <div className="p-3 rounded-2xl bg-slate-900/60 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-slate-400 mr-1">影集 (Collections):</span>
          <button
            onClick={() => { setCollectionId(''); setPage(1); }}
            className={`px-2.5 py-1 rounded-lg font-medium transition-colors ${
              !collectionId ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40' : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-white'
            }`}
          >
            全部照片
          </button>
          {collections.map((c) => (
            <button
              key={c.id}
              onClick={() => { setCollectionId(collectionId === c.id ? '' : c.id); setPage(1); }}
              className={`px-2.5 py-1 rounded-lg font-medium transition-colors flex items-center gap-1 ${
                collectionId === c.id
                  ? 'bg-emerald-500 text-black font-bold'
                  : 'bg-slate-950 text-slate-300 border border-slate-800 hover:border-slate-600'
              }`}
            >
              <span>{c.name}</span>
              <span className="font-mono text-[10px] opacity-75">({c.itemCount})</span>
            </button>
          ))}

          {showNewCol ? (
            <div className="flex items-center gap-1">
              <input
                autoFocus
                value={newColName}
                onChange={(e) => setNewColName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && createCollection()}
                placeholder="输入影集名称..."
                className="px-2.5 py-1 rounded-lg bg-slate-950 border border-sky-500/50 text-xs text-white w-36 select-text"
              />
              <button onClick={createCollection} className="px-2 py-1 rounded-lg bg-sky-500 text-black font-bold text-[11px]">创建</button>
              <button onClick={() => setShowNewCol(false)} className="px-1.5 py-1 text-slate-400 hover:text-white"><X className="w-3.5 h-3.5" /></button>
            </div>
          ) : (
            <button
              onClick={() => setShowNewCol(true)}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center gap-1 text-[11px]"
            >
              <FolderPlus className="w-3.5 h-3.5 text-sky-400" /> 新建影集
            </button>
          )}
        </div>

        {collectionId && (
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => exportCollection(collectionId)}
              className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 font-semibold flex items-center gap-1 text-[11px]"
              title="ADR-001 安全只读导出：仅复制原片到 LocalShelfCatalog/exports，绝不改动源目录"
            >
              <Download className="w-3.5 h-3.5" /> 导出安全副本
            </button>
            <button
              onClick={() => deleteCollection(collectionId)}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/50 text-slate-400 hover:text-rose-300"
              title="删除当前影集（不删除源照片）"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {exportBanner && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-950/40 border border-emerald-500/40 text-xs text-emerald-200 flex items-center justify-between gap-2">
          <span>{exportBanner.msg}</span>
          <div className="flex items-center gap-2 shrink-0">
            {exportBanner.dir && (
              <button
                onClick={() => revealPath(exportBanner.dir!)}
                className="px-2.5 py-1 rounded-lg bg-emerald-500 text-black font-bold text-[11px] flex items-center gap-1"
              >
                <FolderOpen className="w-3.5 h-3.5" /> 打开导出目录
              </button>
            )}
            <button onClick={() => setExportBanner(null)} className="text-emerald-400 hover:text-white"><X className="w-3.5 h-3.5" /></button>
          </div>
        </div>
      )}

      {/* On This Day (那年今日) Memories Strip */}
      {onThisDay && onThisDay.total > 0 && (
        <div className="p-3.5 rounded-2xl bg-gradient-to-r from-amber-950/30 via-slate-900/90 to-sky-950/30 border border-amber-500/30 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs">
              <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="font-bold text-amber-200">
                那年今日 · {onThisDay.month}月{onThisDay.day}日
              </span>
              <span className="text-[11px] text-slate-400">
                {onThisDay.exactMatch ? '历史同日回忆' : '历史同期回忆 (±2天)'} · 跨越 {onThisDay.years?.length || 0} 个年份共 {onThisDay.total} 张
              </span>
            </div>
            <button
              onClick={() => setShowMemories((v) => !v)}
              className="text-[11px] text-slate-400 hover:text-white px-2 py-0.5 rounded-lg bg-slate-900/80 border border-slate-800"
            >
              {showMemories ? '收起' : '展开回忆'}
            </button>
          </div>
          {showMemories && (
            <div className="flex gap-3 overflow-x-auto pb-1">
              {(onThisDay.years || []).map((yr: any) => (
                <div
                  key={yr.year}
                  className="shrink-0 p-2 rounded-xl bg-slate-950/80 border border-slate-800 hover:border-amber-400/50 transition-colors space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-3 text-[11px]">
                    <button
                      onClick={() => {
                        setYear(String(yr.year));
                        setMonth(String(onThisDay.month));
                        setPage(1);
                      }}
                      className="font-bold text-amber-300 hover:text-amber-200 flex items-center gap-1"
                    >
                      <span>{yr.year} 年</span>
                      {yr.yearsAgo > 0 && <span className="text-[10px] text-slate-400 font-normal">({yr.yearsAgo}年前)</span>}
                    </button>
                    <span className="text-[10px] font-mono text-slate-500">{yr.count} 张</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {(yr.photos || []).slice(0, 4).map((mp: PhotoItem) => (
                      <button
                        key={mp.assetId}
                        onClick={() => {
                          setActiveIdx(null);
                          setPinnedPhoto(mp);
                        }}
                        title={`点击直接打开放大检视: ${yr.year}年 · ${mp.title}${mp.speciesZH ? ` (${mp.speciesZH})` : ''}`}
                        className="w-14 h-12 rounded-lg overflow-hidden border border-slate-800 hover:border-sky-400 shrink-0 relative group"
                      >
                        <img
                          src={apiUrl((mp.thumbUrl || mp.url).replace(/size=\d+/, 'size=160'))}
                          alt={mp.title}
                          loading="lazy"
                          className="w-full h-full object-cover group-hover:scale-110 transition-transform"
                        />
                        {mp.speciesZH && (
                          <span className="absolute bottom-0 inset-x-0 bg-black/75 text-[8px] text-emerald-300 truncate px-0.5 text-center">
                            {mp.speciesZH}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Year × Month Timeline Scrubber */}
      {timeline && timeline.years && timeline.years.length > 0 && (
        <div className="p-3 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-2 text-xs">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <span className="text-[11px] font-semibold text-slate-400 flex items-center gap-1 shrink-0 mr-1">
              <Calendar className="w-3.5 h-3.5 text-sky-400" />
              时间轴:
            </span>
            <button
              onClick={() => { setYear(''); setMonth(''); setPage(1); }}
              className={`px-2.5 py-1 rounded-lg font-medium shrink-0 transition-colors ${
                !year ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40' : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-white'
              }`}
            >
              全部年份
            </button>
            {timeline.years.map((y) => (
              <button
                key={y.year}
                onClick={() => {
                  if (year === y.year) {
                    setYear('');
                    setMonth('');
                  } else {
                    setYear(y.year);
                    setMonth('');
                  }
                  setPage(1);
                }}
                className={`px-2.5 py-1 rounded-lg font-medium shrink-0 transition-colors flex items-center gap-1 ${
                  year === y.year
                    ? 'bg-sky-500 text-black font-bold'
                    : 'bg-slate-950 text-slate-300 border border-slate-800 hover:border-sky-500/50'
                }`}
              >
                <span>{y.year}</span>
                <span className="font-mono text-[10px] opacity-75">({y.total.toLocaleString()})</span>
              </button>
            ))}
          </div>

          {year && (() => {
            const activeYr = timeline.years.find((y) => y.year === year);
            if (!activeYr || !activeYr.months.length) return null;
            return (
              <div className="flex items-center gap-1.5 overflow-x-auto pt-1 border-t border-slate-800/80">
                <span className="text-[10px] text-slate-500 shrink-0 mr-1">{year}年月份:</span>
                <button
                  onClick={() => { setMonth(''); setPage(1); }}
                  className={`px-2 py-0.5 rounded-md text-[11px] shrink-0 ${
                    !month ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-semibold' : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-white'
                  }`}
                >
                  全年
                </button>
                {activeYr.months.map((m) => (
                  <button
                    key={m.month}
                    onClick={() => { setMonth(month === String(m.month) ? '' : String(m.month)); setPage(1); }}
                    className={`px-2 py-0.5 rounded-md text-[11px] shrink-0 transition-colors ${
                      month === String(m.month)
                        ? 'bg-emerald-500 text-black font-bold'
                        : 'bg-slate-950 text-slate-300 border border-slate-800 hover:border-emerald-500/50'
                    }`}
                  >
                    {m.month}月 <span className="font-mono text-[10px] opacity-75">({m.count.toLocaleString()})</span>
                  </button>
                ))}
              </div>
            );
          })()}
        </div>
      )}

      {/* Multi-Facet Filter Toolbar */}
      <div className="p-3.5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
            <input
              value={q}
              onChange={(e) => { setQ(e.target.value); setPage(1); }}
              placeholder="搜索文件名、相机、镜头、鸟种、标签、笔记..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-white focus:outline-none focus:border-sky-500 select-text"
            />
          </div>

          <select
            value={folder}
            onChange={(e) => { setFolder(e.target.value); setPage(1); }}
            className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 max-w-[180px]"
          >
            <option value="">全部文件夹</option>
            {(facets.photoFolders || []).map((f: any) => (
              <option key={f.value} value={f.value}>{f.value} ({f.count})</option>
            ))}
          </select>

          <select
            value={camera}
            onChange={(e) => { setCamera(e.target.value); setPage(1); }}
            className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 max-w-[180px]"
          >
            <option value="">全部机身</option>
            {(facets.cameras || []).map((c: any) => (
              <option key={c.value} value={c.value}>{c.value} ({c.count})</option>
            ))}
          </select>

          <select
            value={lens}
            onChange={(e) => { setLens(e.target.value); setPage(1); }}
            className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 max-w-[200px]"
          >
            <option value="">全部镜头</option>
            {(facets.lenses || []).map((l: any) => (
              <option key={l.value} value={l.value}>{l.value} ({l.count})</option>
            ))}
          </select>

          {(facets.photoCities || []).length > 0 && (
            <select
              value={cityZH}
              onChange={(e) => { setCityZH(e.target.value); setPage(1); }}
              className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-teal-500/40 text-teal-200 max-w-[170px]"
            >
              <option value="">全部城市/地点</option>
              {(facets.photoCities || []).map((c: any) => (
                <option key={c.value} value={c.value}>{c.value} ({c.count})</option>
              ))}
            </select>
          )}

          <select
            value={year}
            onChange={(e) => { setYear(e.target.value); setMonth(''); setPage(1); }}
            className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200"
          >
            <option value="">全部年份</option>
            {(facets.photoYears || []).map((y: any) => (
              <option key={y.value} value={y.value}>{y.value} ({y.count})</option>
            ))}
          </select>

          {(facets.birdSpecies || []).length > 0 && (
            <select
              value={species}
              onChange={(e) => { setSpecies(e.target.value); setPage(1); }}
              className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-emerald-500/40 text-emerald-300 max-w-[180px]"
            >
              <option value="">全部鸟种</option>
              {facets.birdSpecies.map((s: any) => (
                <option key={s.scientificName} value={s.scientificName}>{s.commonNameZH} ({s.count})</option>
              ))}
            </select>
          )}
        </div>

        {/* Quick Toggle Pills */}
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          {[
            { label: '仅 RAW+JPEG', active: hasRaw, toggle: () => { setHasRaw(!hasRaw); setPage(1); }, cls: 'bg-amber-500 text-black' },
            { label: '🐦 仅含鸟类', active: hasBird, toggle: () => { setHasBird(!hasBird); setPage(1); }, cls: 'bg-emerald-500 text-black' },
            {
              label: `🔭 长焦 ≥200mm${facets.telephoto200Count ? ` (${facets.telephoto200Count.toLocaleString()})` : ''}`,
              active: telephoto200,
              toggle: () => { setTelephoto200(!telephoto200); setPage(1); },
              cls: 'bg-indigo-400 text-black',
            },
            { label: '📍 含 GPS 定位', active: hasGps, toggle: () => { setHasGps(!hasGps); setPage(1); }, cls: 'bg-teal-400 text-black' },
            { label: '♥ 仅收藏', active: favorite, toggle: () => { setFavorite(!favorite); setPage(1); }, cls: 'bg-rose-500 text-white' },
            { label: '⚡ 连拍组', active: burstOnly, toggle: () => { setBurstOnly(!burstOnly); setPage(1); }, cls: 'bg-sky-400 text-black' },
          ].map((p) => (
            <button
              key={p.label}
              onClick={p.toggle}
              className={`px-2.5 py-1 rounded-full font-semibold border transition-colors ${
                p.active ? `${p.cls} border-transparent` : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Photo Grid */}
      {loading && items.length === 0 ? (
        <div className="py-16 text-center text-sm text-slate-400">正在载入照片...</div>
      ) : items.length === 0 ? (
        <div className="py-16 text-center text-sm text-slate-500">当前筛选条件下没有匹配的照片。</div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-4">
          {items.map((photo, idx) => {
            const isSel = selectedIds.has(photo.assetId);
            return (
            <div
              key={photo.assetId}
              onClick={() => (selectMode ? toggleSelectId(photo.assetId) : setActiveIdx(idx))}
              className={`group relative bg-slate-900 border rounded-2xl overflow-hidden cursor-pointer transition-all duration-200 hover:shadow-xl hover:shadow-sky-500/10 hover:-translate-y-0.5 ${
                isSel ? 'border-sky-400 ring-2 ring-sky-400/40' : 'border-slate-800 hover:border-sky-500/60'
              }`}
            >
              <div className="aspect-[4/3] w-full overflow-hidden relative bg-slate-950">
                <img
                  src={apiUrl(photo.thumbUrl || photo.url)}
                  loading="lazy"
                  alt={photo.title}
                  className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                />

                {/* Top Left Badges & Multi-Select Checkbox */}
                <div className="absolute top-2 left-2 flex items-center gap-1">
                  {selectMode && (
                    <span className={`w-5 h-5 rounded-md flex items-center justify-center border ${
                      isSel ? 'bg-sky-500 border-sky-400 text-black' : 'bg-black/60 border-slate-500 text-slate-300'
                    }`}>
                      {isSel ? <CheckSquare className="w-3.5 h-3.5" /> : <Square className="w-3.5 h-3.5" />}
                    </span>
                  )}
                  {photo.hasRaw && (
                    <span className="px-1.5 py-0.5 bg-amber-500/90 text-black font-bold text-[9px] rounded uppercase">
                      RAW
                    </span>
                  )}
                  {photo.burstGroupId && (
                    <span className="px-1.5 py-0.5 bg-sky-500/90 text-black font-semibold text-[9px] rounded-full flex items-center gap-0.5">
                      <Layers className="w-2.5 h-2.5" />
                      {photo.burstCount && photo.burstCount > 1 ? photo.burstCount : 'Burst'}
                    </span>
                  )}
                </div>

                {/* Top Right Favorite Quick Button */}
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    updateCuration(photo, { favorite: !photo.favorite });
                  }}
                  className={`absolute top-2 right-2 p-1.5 rounded-full backdrop-blur-md transition-all ${
                    photo.favorite
                      ? 'bg-rose-500/90 text-white opacity-100'
                      : 'bg-black/50 text-slate-300 opacity-0 group-hover:opacity-100 hover:text-rose-400'
                  }`}
                >
                  <Heart className={`w-3.5 h-3.5 ${photo.favorite ? 'fill-current' : ''}`} />
                </button>

                {/* Species Tag */}
                {photo.speciesZH && (
                  <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between bg-slate-950/85 backdrop-blur-md px-2.5 py-1 rounded-lg border border-slate-800/80 text-[11px]">
                    <span className="font-semibold text-white truncate">{photo.speciesZH}</span>
                    <span className="text-[10px] text-emerald-400 font-mono shrink-0 ml-1">
                      {photo.birdConfirmed ? '✓' : `${((photo.confidence || 0) * 100).toFixed(0)}%`}
                    </span>
                  </div>
                )}
              </div>

              <div className="p-3 space-y-1 bg-slate-900/60">
                <div className="flex items-center justify-between gap-1">
                  <div className="text-xs font-semibold text-white truncate">{photo.title}</div>
                  {photo.userRating ? (
                    <span className="text-[10px] text-amber-400 font-mono shrink-0">★{photo.userRating}</span>
                  ) : null}
                </div>
                <div className="flex items-center justify-between text-[10px] text-slate-400">
                  <span className="truncate">{photo.camera || photo.folder || '—'}</span>
                  <span className="shrink-0 ml-1">{[photo.iso ? `ISO${photo.iso}` : null, photo.aperture].filter(Boolean).join(' · ')}</span>
                </div>
              </div>
            </div>
            );
          })}
        </div>
      )}

      {/* Floating Multi-Select Batch Curation Action Bar */}
      {selectMode && (
        <div className="sticky bottom-3 z-30 p-3.5 rounded-2xl bg-slate-900/95 backdrop-blur-md border border-sky-500/50 shadow-2xl flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-bold text-sky-300">已选择 {selectedIds.size} 张</span>
            <button
              onClick={() => setSelectedIds(new Set(items.map((x) => x.assetId)))}
              className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px]"
            >
              全选本页 ({items.length})
            </button>
            <button
              onClick={() => setSelectedIds(new Set())}
              className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white text-[11px]"
            >
              清空
            </button>
          </div>

          {selectedIds.size > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => runBatchCurate({ favorite: true }, '批量收藏')}
                className="px-2.5 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 font-semibold flex items-center gap-1"
              >
                <Heart className="w-3.5 h-3.5" /> 收藏
              </button>
              <div className="flex items-center gap-0.5 px-2 py-1 rounded-lg bg-slate-950 border border-slate-800">
                <span className="text-[10px] text-slate-400 mr-1">评星:</span>
                {[1, 2, 3, 4, 5].map((st) => (
                  <button
                    key={st}
                    onClick={() => runBatchCurate({ rating: st }, `设为 ${st} 星`)}
                    className="p-0.5 text-amber-400 hover:scale-125 transition-transform"
                    title={`批量设为 ${st} 星`}
                  >
                    <Star className="w-3.5 h-3.5 fill-amber-400" />
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1">
                <input
                  value={batchTagInput}
                  onChange={(e) => setBatchTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && batchTagInput.trim()) {
                      runBatchCurate({ addTags: [batchTagInput.trim()] }, `添加标签 #${batchTagInput.trim()}`);
                      setBatchTagInput('');
                    }
                  }}
                  placeholder="批量加标签..."
                  className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-white w-28 select-text"
                />
                <button
                  onClick={() => {
                    if (!batchTagInput.trim()) return;
                    runBatchCurate({ addTags: [batchTagInput.trim()] }, `添加标签 #${batchTagInput.trim()}`);
                    setBatchTagInput('');
                  }}
                  className="px-2 py-1 rounded-lg bg-sky-500 text-black font-bold"
                >
                  +标签
                </button>
              </div>
              {collections.length > 0 && (
                <select
                  defaultValue=""
                  onChange={(e) => {
                    const cid = e.target.value;
                    if (!cid) return;
                    const cname = collections.find((c) => c.id === cid)?.name || '影集';
                    runBatchCurate({ collectionId: cid }, `加入影集「${cname}」`);
                    e.target.value = '';
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-semibold"
                >
                  <option value="">加入影集...</option>
                  {collections.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              )}
            </div>
          )}
        </div>
      )}

      {/* Pagination Bar */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-2 border-t border-slate-800 text-xs text-slate-400">
          <span>
            显示第 {(page - 1) * 60 + 1}–{Math.min(page * 60, total)} 张 · 共 {total.toLocaleString()} 张 (第 {page} / {totalPages} 页)
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-white disabled:opacity-40 flex items-center gap-1"
            >
              <ChevronLeft className="w-4 h-4" /> 上一页
            </button>
            <button
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages}
              className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-white disabled:opacity-40 flex items-center gap-1"
            >
              下一页 <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* 100% Interactive Pan & Zoom Loupe Lightbox Modal */}
      {activePhoto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-md p-4"
          onClick={closeLightbox}
        >
          <div
            className="relative w-full max-w-6xl bg-slate-900 border border-slate-700/80 rounded-2xl overflow-hidden shadow-2xl flex flex-col max-h-[94vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800 bg-slate-950/70 gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Camera className="w-4 h-4 text-sky-400 shrink-0" />
                <h3 className="text-sm font-bold text-white truncate">{activePhoto.title}</h3>
                <span className="text-[11px] px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-mono truncate">
                  {activePhoto.filename}
                </span>
                {activeIdx !== null ? (
                  <span className="text-[11px] text-slate-500 font-mono shrink-0">
                    ({activeIdx + 1}/{items.length})
                  </span>
                ) : (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 shrink-0">那年今日</span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {onIdentifyBird && (
                  <button
                    onClick={() => {
                      const id = activePhoto.assetId;
                      closeLightbox();
                      onIdentifyBird(id);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs flex items-center gap-1.5"
                  >
                    <Bird className="w-3.5 h-3.5" /> AI 识鸟
                  </button>
                )}
                <button
                  onClick={() => setZoom((z) => (z === 1 ? 2.5 : z === 2.5 ? 4 : 1))}
                  className={`px-3 py-1.5 rounded-lg border text-xs flex items-center gap-1.5 transition-colors ${
                    zoom > 1
                      ? 'bg-sky-500 text-black border-sky-400 font-bold'
                      : 'bg-slate-800 text-slate-300 border-slate-700 hover:text-white'
                  }`}
                >
                  {zoom > 1 ? <ZoomOut className="w-3.5 h-3.5" /> : <ZoomIn className="w-3.5 h-3.5" />}
                  {zoom === 1 ? '100% 放大 (Z)' : `${Math.round(zoom * 100)}% (移动鼠标平移)`}
                </button>
                <button
                  onClick={closeLightbox}
                  className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-300 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {statusToast && (
              <div className="px-5 py-1.5 bg-sky-500/20 text-sky-300 text-xs font-medium border-b border-sky-500/30">
                {statusToast}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 p-5 overflow-y-auto">
              {/* Interactive Pan/Zoom Canvas + Burst Strip */}
              <div className="lg:col-span-8 space-y-3">
                <div
                  onClick={() => setZoom((z) => (z === 1 ? 2.5 : 1))}
                  onMouseMove={(e) => {
                    if (zoom <= 1) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    setPan({
                      x: Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100)),
                      y: Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100)),
                    });
                  }}
                  className="aspect-[4/3] bg-black rounded-xl overflow-hidden relative border border-slate-800 flex items-center justify-center cursor-zoom-in"
                >
                  <img
                    src={apiUrl(zoom > 1 ? activePhoto.url : activePhoto.thumbUrl ? activePhoto.thumbUrl.replace(/size=\d+/, 'size=1080') : activePhoto.url)}
                    alt={activePhoto.title}
                    className="w-full h-full object-contain transition-transform duration-150"
                    style={{
                      transform: `scale(${zoom})`,
                      transformOrigin: `${pan.x}% ${pan.y}%`,
                    }}
                  />
                  {/* Prev / Next arrows */}
                  {activeIdx !== null && activeIdx > 0 && (
                    <button
                      onClick={(e) => { e.stopPropagation(); setPinnedPhoto(null); setActiveIdx(activeIdx - 1); }}
                      className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/60 hover:bg-black/90 text-white flex items-center justify-center border border-slate-700"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                  )}
                  {activeIdx !== null && activeIdx < items.length - 1 && (
                    <button
                      onClick={(e) => { e.stopPropagation(); setPinnedPhoto(null); setActiveIdx(activeIdx + 1); }}
                      className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/60 hover:bg-black/90 text-white flex items-center justify-center border border-slate-700"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>
                  )}
                </div>

                {/* Burst Siblings Strip */}
                {burstSiblings.length > 1 && (
                  <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2">
                    <div className="text-[11px] font-semibold text-sky-300 flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5" />
                      同组高速连拍 ({burstSiblings.length} 张 · 点击切换对比合焦锐度)
                    </div>
                    <div className="flex gap-2 overflow-x-auto pb-1">
                      {burstSiblings.map((sb) => {
                        const foundIdx = items.findIndex((x) => x.assetId === sb.assetId);
                        const isCur = sb.assetId === activePhoto.assetId;
                        return (
                          <button
                            key={sb.assetId}
                            onClick={() => {
                              if (foundIdx >= 0) {
                                setPinnedPhoto(null);
                                setActiveIdx(foundIdx);
                              } else {
                                setActiveIdx(null);
                                setPinnedPhoto(sb);
                              }
                            }}
                            className={`shrink-0 w-20 rounded-lg overflow-hidden border ${
                              isCur ? 'border-sky-400 ring-2 ring-sky-400/30' : 'border-slate-800 hover:border-slate-600'
                            }`}
                          >
                            <img src={apiUrl(sb.thumbUrl?.replace(/size=\d+/, 'size=160'))} alt="" className="w-full h-14 object-cover" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Right Sidebar: Curation + EXIF + Bird + OS Actions */}
              <div className="lg:col-span-4 space-y-3.5 text-xs">
                {/* Rating & Favorite */}
                <div className="p-3.5 bg-slate-950/70 border border-slate-800 rounded-xl flex items-center justify-between">
                  <div className="flex items-center gap-1">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        onClick={() => updateCuration(activePhoto, { rating: activePhoto.userRating === star ? 0 : star })}
                        className="p-0.5"
                      >
                        <Star className={`w-4 h-4 ${star <= (activePhoto.userRating || 0) ? 'text-amber-400 fill-amber-400' : 'text-slate-600 hover:text-amber-300'}`} />
                      </button>
                    ))}
                  </div>
                  <button
                    onClick={() => updateCuration(activePhoto, { favorite: !activePhoto.favorite })}
                    className={`px-3 py-1 rounded-lg font-semibold flex items-center gap-1.5 ${
                      activePhoto.favorite ? 'bg-rose-500 text-white' : 'bg-slate-800 text-slate-300 hover:text-white'
                    }`}
                  >
                    <Heart className={`w-3.5 h-3.5 ${activePhoto.favorite ? 'fill-current' : ''}`} />
                    {activePhoto.favorite ? '已收藏 (F)' : '收藏 (F)'}
                  </button>
                </div>

                {/* Real-Time Canvas RGB Histogram & Focus Sharpness Meter */}
                <div className="p-3.5 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="uppercase text-slate-400 font-semibold flex items-center gap-1.5">
                      <BarChart3 className="w-3.5 h-3.5 text-sky-400" /> RGB 曝光直方图
                    </span>
                    {sharpnessScore != null && (
                      <span className={`font-mono font-bold flex items-center gap-1 ${
                        sharpnessScore >= 55 ? 'text-emerald-400' : sharpnessScore >= 32 ? 'text-sky-300' : 'text-amber-400'
                      }`}>
                        <Focus className="w-3 h-3" /> 锐度 {sharpnessScore.toFixed(0)}/100
                      </span>
                    )}
                  </div>
                  <RgbHistogram
                    imageUrl={apiUrl(activePhoto.thumbUrl ? `${activePhoto.thumbUrl.replace(/size=\d+/, 'size=320')}&cors=1` : activePhoto.url)}
                  />
                  {sharpnessScore != null && (
                    <div className="h-1.5 w-full bg-slate-900 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          sharpnessScore >= 55 ? 'bg-emerald-400' : sharpnessScore >= 32 ? 'bg-sky-400' : 'bg-amber-400'
                        }`}
                        style={{ width: `${Math.max(4, Math.min(100, sharpnessScore))}%` }}
                      />
                    </div>
                  )}
                </div>

                {/* EXIF */}
                <div className="p-3.5 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2.5">
                  <div className="text-[11px] uppercase text-slate-400 font-semibold flex items-center gap-1.5">
                    <Info className="w-3.5 h-3.5 text-sky-400" />
                    EXIF 拍摄参数
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 text-[11px]">
                    <div><div className="text-slate-500">机身</div><div className="text-white font-medium">{activePhoto.camera ?? '—'}</div></div>
                    <div><div className="text-slate-500">镜头</div><div className="text-white font-medium">{activePhoto.lens ?? '—'}</div></div>
                    <div><div className="text-slate-500">曝光</div><div className="text-white font-medium">{[activePhoto.aperture, activePhoto.shutter, activePhoto.iso ? `ISO ${activePhoto.iso}` : null].filter(Boolean).join(' · ') || '—'}</div></div>
                    <div><div className="text-slate-500">焦距</div><div className="text-white font-medium">{activePhoto.focalLength ? `${activePhoto.focalLength}mm` : '—'}</div></div>
                    <div><div className="text-slate-500">尺寸 / 体积</div><div className="text-white font-medium">{activePhoto.width && activePhoto.height ? `${activePhoto.width}×${activePhoto.height}` : '—'}{activePhoto.sizeBytes ? ` (${formatBytes(activePhoto.sizeBytes)})` : ''}</div></div>
                    <div><div className="text-slate-500">格式</div><div className="text-amber-300 font-mono">{activePhoto.hasRaw ? `RAW + ${activePhoto.filename.split('.').pop()?.toUpperCase()}` : activePhoto.filename.split('.').pop()?.toUpperCase()}</div></div>
                    <div className="col-span-2"><div className="text-slate-500">拍摄时间</div><div className="text-white font-medium">{activePhoto.takenAt ? new Date(activePhoto.takenAt * 1000).toLocaleString() : '—'}</div></div>
                  </div>
                </div>

                {activePhoto.speciesZH && (
                  <div className="p-3.5 bg-emerald-950/30 border border-emerald-500/30 rounded-xl space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[10px] uppercase text-emerald-400 font-bold">BioCLIP 2 鸟类标签</div>
                      {(activePhoto.protectionLevel === 'CN-I' || activePhoto.protectionLevel === 'CN-II') && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-300 border border-amber-400/40 text-[9px] font-bold inline-flex items-center gap-0.5">
                          <Shield className="w-2.5 h-2.5" /> {activePhoto.protectionZH}
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-bold text-white">
                      {activePhoto.speciesZH} <span className="italic font-normal text-slate-300">({activePhoto.species})</span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {activePhoto.birdFamilyZH ? `${activePhoto.birdFamilyZH} · ` : ''}
                      {activePhoto.birdConfirmed ? '✓ 人工已确认' : `置信度 ${((activePhoto.confidence || 0) * 100).toFixed(1)}%`}
                    </div>
                  </div>
                )}

                {/* Collections Membership Toggles */}
                {collections.length > 0 && (
                  <div className="p-3.5 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2">
                    <div className="text-[11px] text-slate-400 font-semibold flex items-center gap-1.5">
                      <FolderPlus className="w-3.5 h-3.5 text-emerald-400" /> 所属影集 (Collections)
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {collections.map((c) => {
                        const inCol = (activePhoto.collectionIds || []).includes(c.id);
                        return (
                          <button
                            key={c.id}
                            onClick={() => togglePhotoCollection(activePhoto, c.id)}
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold border transition-colors ${
                              inCol
                                ? 'bg-emerald-500 text-black border-transparent'
                                : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                            }`}
                          >
                            {inCol ? '✓ ' : '+ '}{c.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {activePhoto.lat != null && activePhoto.lng != null && (
                  <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl flex items-center gap-2 text-emerald-300 font-mono text-[11px]">
                    <MapPin className="w-3.5 h-3.5" />
                    {activePhoto.lat.toFixed(5)}, {activePhoto.lng.toFixed(5)}
                  </div>
                )}

                {/* Tags & Notes */}
                <div className="p-3.5 bg-slate-950/70 border border-slate-800 rounded-xl space-y-2">
                  <div className="text-[11px] text-slate-400 font-semibold flex items-center gap-1.5">
                    <Tag className="w-3.5 h-3.5 text-sky-400" /> 标签与备注
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(activePhoto.tags || []).map((t) => (
                      <span key={t} className="px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/30 text-[10px] flex items-center gap-1">
                        {t}
                        <button onClick={() => removeTag(t)} className="hover:text-white">×</button>
                      </span>
                    ))}
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      value={newTag}
                      onChange={(e) => setNewTag(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && addTag()}
                      placeholder="添加标签..."
                      className="flex-1 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white select-text"
                    />
                    <button onClick={addTag} className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white">
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={noteDraft}
                    onChange={(e) => setNoteDraft(e.target.value)}
                    onBlur={() => noteDraft !== (activePhoto.notes || '') && updateCuration(activePhoto, { notes: noteDraft })}
                    placeholder="备注（失焦自动保存到本地目录）..."
                    className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white select-text"
                  />
                </div>

                {/* Native Windows OS Actions */}
                {activePhoto.resourceId && (
                  <div className="flex gap-2">
                    <button
                      onClick={() => revealInExplorer(activePhoto.resourceId)}
                      className="flex-1 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium flex items-center justify-center gap-1.5"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-sky-400" /> 资源管理器定位
                    </button>
                    <button
                      onClick={() => openOriginal(activePhoto.resourceId)}
                      className="flex-1 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium flex items-center justify-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-emerald-400" /> 系统原图打开
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
