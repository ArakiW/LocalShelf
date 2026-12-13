import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  HardDrive, ShieldCheck, Database, FolderCheck, CheckCircle2, FolderPlus,
  RefreshCw, Trash2, AlertCircle, Loader2, BarChart3, Copy, FolderOpen, Sparkles, Camera,
  Archive, Focus, Heart, Zap, Images,
} from 'lucide-react';
import { apiGet, apiSend, apiUrl, buildQuery, formatBytes } from '../api';

interface Drive {
  id: string;
  path: string;
  label: string;
  filesystem: string;
  isReadOnlyAccess: boolean;
  type: string;
  totalBytes: number;
  freeBytes: number;
}

interface LibraryRoot {
  id: string;
  path: string;
  addedDate: number;
  lastScanDate: number | null;
  lastScanSummary: Record<string, number> | null;
  counts: Record<string, number>;
}

interface ScanStatus {
  state: string;
  rootId: string | null;
  path: string | null;
  phase: string | null;
  filesSeen: number;
  error: string | null;
  queued: string[];
}

interface Props {
  drives: Drive[];
  catalogDir: string;
  onLibraryChanged: () => void;
}

export const DriveManager: React.FC<Props> = ({ drives, catalogDir, onLibraryChanged }) => {
  const [roots, setRoots] = useState<LibraryRoot[]>([]);
  const [scan, setScan] = useState<ScanStatus | null>(null);
  const [typedPath, setTypedPath] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [health, setHealth] = useState<any>(null);
  const [dups, setDups] = useState<any>(null);
  const [scanningDups, setScanningDups] = useState(false);
  const [similarData, setSimilarData] = useState<any>(null);
  const [scanningSimilar, setScanningSimilar] = useState(false);
  const [similarHamming, setSimilarHamming] = useState<number>(6);
  const [similarFolder, setSimilarFolder] = useState('');
  const [photoFolders, setPhotoFolders] = useState<{ value: string; count: number }[]>([]);
  const [favSaved, setFavSaved] = useState<Record<string, boolean>>({});
  const [backups, setBackups] = useState<{ filename: string; path: string; sizeBytes: number; createdAt: number }[]>([]);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState<string | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  const wasBusy = useRef(false);

  const loadRootsAndHealth = useCallback(() => {
    apiGet<LibraryRoot[]>('/api/roots').then(setRoots).catch(() => {});
    apiGet<any>('/api/library/health').then(setHealth).catch(() => {});
    apiGet<any[]>('/api/catalog/backups').then(setBackups).catch(() => {});
    apiGet<any>('/api/facets').then((f) => setPhotoFolders(f.photoFolders || [])).catch(() => {});
  }, []);

  const busy = !!scan && (scan.state !== 'idle' || scan.queued.length > 0);

  useEffect(() => {
    loadRootsAndHealth();
    let cancelled = false;
    const tick = async () => {
      try {
        const st = await apiGet<ScanStatus>('/api/scan/status');
        if (cancelled) return;
        setScan(st);
        const nowBusy = st.state !== 'idle' || st.queued.length > 0;
        if (wasBusy.current && !nowBusy) {
          loadRootsAndHealth();
          onLibraryChanged();
        }
        wasBusy.current = nowBusy;
      } catch {
        /* backend offline */
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [loadRootsAndHealth, onLibraryChanged]);

  const addFolder = async (path: string) => {
    if (!path.trim()) return;
    setError(null);
    try {
      await apiSend('POST', '/api/roots', { path: path.trim() });
      wasBusy.current = true;
      setTypedPath('');
      loadRootsAndHealth();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const pickFolder = async () => {
    if (!window.electronAPI) {
      setError('桌面文件夹选择器仅在 Electron 桌面版中可用，请在输入框直接粘贴路径。');
      return;
    }
    const folder = await window.electronAPI.selectDrive();
    if (folder) addFolder(folder);
  };

  const rescan = async (id: string, forceFull = false) => {
    setError(null);
    try {
      await apiSend('POST', '/api/roots/rescan', { id, forceFull });
      wasBusy.current = true;
      setToast(forceFull ? '已加入全量重新扫描队列' : '已加入目录时间戳增量快扫队列（自动跳过未改动目录）');
    } catch (e: any) {
      setError(e.message);
    }
  };

  const remove = async (root: LibraryRoot) => {
    if (!window.confirm(`从媒体库移除 "${root.path}"？\n\n仅删除本地索引记录，绝不触碰您的硬盘原始文件。`)) return;
    setError(null);
    try {
      await apiSend('DELETE', `/api/roots?id=${encodeURIComponent(root.id)}`);
      loadRootsAndHealth();
      onLibraryChanged();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const clearThumbCache = async () => {
    setClearingCache(true);
    try {
      const res = await apiSend<any>('POST', '/api/cache/clear-thumbs');
      setToast(`已清理 ${res.filesRemoved} 个缩略图缓存，释放 ${formatBytes(res.freedBytes)}`);
      loadRootsAndHealth();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setClearingCache(false);
    }
  };

  const scanDuplicates = async () => {
    setScanningDups(true);
    setError(null);
    try {
      const res = await apiGet<any>('/api/library/duplicates?limit=60');
      setDups(res);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setScanningDups(false);
    }
  };

  const scanSimilarPhotos = async () => {
    setScanningSimilar(true);
    setError(null);
    try {
      const qs = buildQuery({
        maxHamming: similarHamming,
        maxScan: 500,
        folder: similarFolder || undefined,
        limit: 30,
      });
      const res = await apiGet<any>(`/api/library/similar-photos${qs}`);
      setSimilarData(res);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setScanningSimilar(false);
    }
  };

  const keepAsFavorite = async (assetId: string) => {
    try {
      await apiSend('POST', '/api/curation', { assetId, favorite: true });
      setFavSaved((prev) => ({ ...prev, [assetId]: true }));
      setToast('已将最清晰原片加入个人收藏 (ADR-001 绝不删除其他原片)');
      onLibraryChanged();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const createCatalogBackup = async () => {
    setCreatingBackup(true);
    setError(null);
    try {
      const res = await apiSend<any>('POST', '/api/catalog/backup', {});
      setToast(`已生成目录安全快照 ${res.backup?.filename} (${formatBytes(res.backup?.sizeBytes || 0)})`);
      apiGet<any[]>('/api/catalog/backups').then(setBackups).catch(() => {});
    } catch (e: any) {
      setError(e.message);
    } finally {
      setCreatingBackup(false);
    }
  };

  const restoreCatalogBackup = async (filename: string) => {
    if (
      !window.confirm(
        `确定要在线恢复目录快照 "${filename}" 吗？\n\n安全保障：恢复前系统会自动为您当前数据库创建一份 localshelf_pre_restore_*.zip 应急备份，且绝不触碰任何硬盘媒体原文件。`
      )
    ) {
      return;
    }
    setRestoringBackup(filename);
    setError(null);
    try {
      const res = await apiSend<any>('POST', '/api/catalog/restore', { filename });
      setToast(`已成功在线恢复快照 ${res.restoredFrom}（应急备份：${res.safetyBackup?.filename || '已保存'}）`);
      loadRootsAndHealth();
      onLibraryChanged();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setRestoringBackup(null);
    }
  };

  const revealPath = async (path: string) => {
    try {
      await apiSend('POST', '/api/system/reveal', { path });
    } catch (e: any) {
      setError(e.message);
    }
  };

  const revealResource = async (resourceId: string) => {
    try {
      await apiSend('POST', '/api/system/reveal', { resourceId });
    } catch (e: any) {
      setError(e.message);
    }
  };

  const countLabel = (root: LibraryRoot) => {
    const c = root.counts || {};
    const parts = [
      c.photo ? `${c.photo} 照片` : null,
      c.film ? `${c.film} 影片` : null,
      c.series ? `${c.series} 剧集` : null,
      c.album ? `${c.album} 专辑` : null,
    ].filter(Boolean);
    return parts.length ? parts.join(' • ') : '尚未发现媒体';
  };

  const totalMediaBytes = health?.storageBytes?.total || 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <HardDrive className="w-5 h-5 text-sky-400" />
            NAS 硬盘仓、库健康分析与只读哨兵 (Storage &amp; Library Health)
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            管理本地磁盘与 NAS 媒体库根目录 · 全库容量分布统计 · 器材统计 · 只读重复文件审计
          </p>
        </div>
      </div>

      {toast && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-950/40 border border-emerald-500/30 text-xs text-emerald-300 flex items-center justify-between">
          <span>{toast}</span>
          <button onClick={() => setToast(null)} className="text-emerald-400 hover:text-white">×</button>
        </div>
      )}

      {/* Safety Notice Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 bg-emerald-950/20 border border-emerald-500/30 rounded-2xl flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          <div className="text-xs space-y-1">
            <div className="text-emerald-300 font-bold">ADR-001: 严格只读数据源保护</div>
            <p className="text-slate-300 leading-relaxed">
              所有本地硬盘与 NAS 共享仅以只读方式扫描。绝不向源媒体文件夹写入缩略图、数据库或转码产物。
            </p>
          </div>
        </div>

        <div className="p-4 bg-sky-950/20 border border-sky-500/30 rounded-2xl flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <Database className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
            <div className="text-xs space-y-1 min-w-0">
              <div className="text-sky-300 font-bold">SSD 目录索引与缩略图缓存</div>
              <p className="text-slate-300 font-mono truncate select-text">{catalogDir || '%LOCALAPPDATA%\\LocalShelfCatalog'}</p>
              {health?.storageBytes && (
                <p className="text-[11px] text-slate-400">
                  缩略图缓存: {health.storageBytes.thumbFiles} 个文件 ({formatBytes(health.storageBytes.thumbCache)})
                </p>
              )}
            </div>
          </div>
          <button
            onClick={clearThumbCache}
            disabled={clearingCache}
            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] shrink-0 disabled:opacity-50"
          >
            {clearingCache ? '清理中...' : '清理缓存'}
          </button>
        </div>
      </div>

      {/* Library Folders */}
      <div className="p-5 bg-slate-900 border border-slate-800 rounded-2xl space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <FolderCheck className="w-4 h-4 text-sky-400" />
            媒体库根目录 (Library Folders)
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={typedPath}
              onChange={(e) => setTypedPath(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && addFolder(typedPath)}
              placeholder="输入本地或 UNC 路径，如 D:\Media"
              className="w-64 px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white font-mono focus:outline-none focus:border-sky-500 select-text"
            />
            <button
              onClick={() => (typedPath.trim() ? addFolder(typedPath) : pickFolder())}
              className="px-3 py-1.5 bg-sky-500 hover:bg-sky-400 text-black font-semibold text-xs rounded-xl flex items-center gap-1.5"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              {typedPath.trim() ? '添加路径' : '浏览文件夹…'}
            </button>
            {roots.length > 0 && (
              <>
                <button
                  onClick={() => rescan('all', false)}
                  disabled={busy}
                  title="仅扫描时间戳或文件数量发生变化的目录，大库秒级同步"
                  className="px-3 py-1.5 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 font-semibold text-xs rounded-xl flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Zap className={`w-3.5 h-3.5 ${busy ? 'animate-pulse' : ''}`} />
                  全部增量快扫
                </button>
                <button
                  onClick={() => rescan('all', true)}
                  disabled={busy}
                  title="强制完整重新遍历所有目录与文件"
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-xl flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                  全量重扫
                </button>
              </>
            )}
          </div>
        </div>

        {error && (
          <div className="px-3 py-2 rounded-xl bg-rose-950/40 border border-rose-500/30 text-xs text-rose-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" /> {error}
          </div>
        )}

        {busy && scan && (
          <div className="px-3 py-2 rounded-xl bg-sky-950/30 border border-sky-500/30 text-xs text-sky-300 flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span className="truncate">
              正在扫描 {scan.path || '…'} — 已遍历 {scan.filesSeen.toLocaleString()} 个文件{scan.phase ? ` (${scan.phase})` : ''}
              {scan.queued.length > 0 ? ` • ${scan.queued.length} 个排队中` : ''}
            </span>
          </div>
        )}
        {!busy && scan?.error && (
          <div className="px-3 py-2 rounded-xl bg-amber-950/30 border border-amber-500/30 text-xs text-amber-300">
            上次扫描错误: {scan.error}
          </div>
        )}

        {roots.length === 0 ? (
          <p className="text-xs text-slate-400">尚未添加媒体库文件夹。各工坊目前显示演示数据，添加目录后立即切换为您的真实资产。</p>
        ) : (
          <div className="divide-y divide-slate-800">
            {roots.map((root) => {
              const scanning = busy && (scan?.rootId === root.id || scan?.queued.includes(root.id));
              return (
                <div key={root.id} className="py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-mono text-white truncate select-text">{root.path}</div>
                    <div className="text-[11px] text-slate-400">
                      {countLabel(root)}
                      {root.lastScanDate ? ` • 上次扫描 ${new Date(root.lastScanDate * 1000).toLocaleString()}` : ' • 未扫描'}
                      {root.lastScanSummary?.durationSeconds != null ? ` (${root.lastScanSummary.durationSeconds}s)` : ''}
                      {(root.lastScanSummary as any)?.incremental && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-semibold">
                          ⚡ 增量跳过 {(root.lastScanSummary as any)?.skippedDirs ?? 0} 未变目录
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => revealPath(root.path)}
                      title="在资源管理器中打开"
                      className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => rescan(root.id, false)}
                      disabled={scanning}
                      title="目录级增量快扫（秒级跳过未改动文件夹）"
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50"
                    >
                      <Zap className="w-3 h-3" /> 增量快扫
                    </button>
                    <button
                      onClick={() => rescan(root.id, true)}
                      disabled={scanning}
                      title="强制全量重扫"
                      className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
                    </button>
                    <button
                      onClick={() => remove(root)}
                      disabled={scanning}
                      title="从索引移除"
                      className="p-2 rounded-lg bg-slate-800 hover:bg-rose-900/60 text-slate-300 hover:text-rose-300 disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Library Health & Analytics */}
      {health && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-sky-400" />
                全库容量与资产健康度 (总索引 {formatBytes(totalMediaBytes)})
              </h3>
              <span className="text-xs font-mono text-slate-400">{health.counts?.resources?.toLocaleString() || 0} 文件</span>
            </div>

            <div className="space-y-2.5 text-xs">
              {[
                { label: '电影与本地视频', bytes: health.storageBytes?.film || 0, count: health.counts?.films || 0, color: 'bg-sky-500' },
                { label: '摄影与 RAW 原片', bytes: health.storageBytes?.photo || 0, count: health.counts?.photos || 0, color: 'bg-emerald-500' },
                { label: '剧集与动漫分集', bytes: health.storageBytes?.series || 0, count: health.counts?.series || 0, color: 'bg-rose-500' },
                { label: '无损音乐与黑胶专辑', bytes: health.storageBytes?.album || 0, count: health.counts?.albums || 0, color: 'bg-amber-400' },
              ].map((row) => {
                const pct = totalMediaBytes > 0 ? (row.bytes / totalMediaBytes) * 100 : 0;
                return (
                  <div key={row.label} className="space-y-1">
                    <div className="flex justify-between">
                      <span className="text-slate-200">{row.label} <span className="text-slate-500">({row.count.toLocaleString()})</span></span>
                      <span className="font-mono text-slate-300">{formatBytes(row.bytes)} ({pct.toFixed(1)}%)</span>
                    </div>
                    <div className="h-2 bg-slate-950 rounded-full overflow-hidden">
                      <div className={`h-full rounded-full ${row.color}`} style={{ width: `${Math.max(pct, row.bytes > 0 ? 1 : 0)}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-800 text-xs">
              <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800/80">
                <div className="text-[10px] text-slate-500">RAW+JPEG 配对</div>
                <div className="font-mono font-bold text-amber-300">{health.counts?.rawPairedPhotos?.toLocaleString() || 0}</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800/80">
                <div className="text-[10px] text-slate-500">已识别鸟种</div>
                <div className="font-mono font-bold text-emerald-400">{health.counts?.birdSpecies || 0} 种 / {health.counts?.birdPhotos || 0} 张</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800/80">
                <div className="text-[10px] text-slate-500">个人收藏</div>
                <div className="font-mono font-bold text-rose-400">{health.counts?.favorites || 0}</div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800/80">
                <div className="text-[10px] text-slate-500">星级评分资产</div>
                <div className="font-mono font-bold text-sky-400">{health.counts?.rated || 0}</div>
              </div>
            </div>
          </div>

          {/* Camera & Lens Breakdown */}
          <div className="lg:col-span-5 p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Camera className="w-4 h-4 text-emerald-400" />
              主力摄影机身与镜头统计
            </h3>
            {health.topCameras?.length > 0 ? (
              <div className="space-y-3 text-xs">
                <div className="space-y-1.5">
                  <div className="text-[10px] uppercase text-slate-500 font-bold">Top Cameras</div>
                  {health.topCameras.slice(0, 5).map((c: any) => (
                    <div key={c.name} className="flex justify-between">
                      <span className="text-slate-200 truncate">{c.name}</span>
                      <span className="font-mono text-sky-400 shrink-0 ml-2">{c.count.toLocaleString()} 张</span>
                    </div>
                  ))}
                </div>
                {health.topLenses?.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-slate-800">
                    <div className="text-[10px] uppercase text-slate-500 font-bold">Top Lenses</div>
                    {health.topLenses.slice(0, 5).map((l: any) => (
                      <div key={l.name} className="flex justify-between">
                        <span className="text-slate-300 truncate">{l.name}</span>
                        <span className="font-mono text-emerald-400 shrink-0 ml-2">{l.count.toLocaleString()} 张</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500">添加包含 EXIF 的摄影文件夹后自动统计器材使用分布。</p>
            )}
          </div>
        </div>
      )}

      {/* Read-Only Duplicate File Audit */}
      <div className="p-5 bg-slate-900 border border-slate-800 rounded-2xl space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Copy className="w-4 h-4 text-amber-400" />
              重复大文件只读体检 (Read-Only Duplicate Audit)
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              基于文件体积与首中尾 SHA-256 指纹精准定位跨目录重复副本，仅定位不删除，确保数据安全。
            </p>
          </div>
          <button
            onClick={scanDuplicates}
            disabled={scanningDups}
            className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-bold text-xs flex items-center gap-1.5 shrink-0 disabled:opacity-50"
          >
            {scanningDups ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            {scanningDups ? '正在校验指纹...' : '扫描重复文件'}
          </button>
        </div>

        {dups && (
          <div className="space-y-3">
            <div className="px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs flex items-center justify-between">
              <span className="text-slate-300">
                共发现 <span className="text-amber-400 font-bold font-mono">{dups.groupCount}</span> 组重复文件
              </span>
              <span className="font-mono text-emerald-400">可回收冗余空间: {formatBytes(dups.reclaimableBytes)}</span>
            </div>
            {dups.groups.length > 0 && (
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {dups.groups.map((g: any) => (
                  <div key={g.hash} className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 text-xs space-y-1.5">
                    <div className="flex justify-between font-mono text-[11px]">
                      <span className="text-amber-300 font-semibold">{g.count} 份相同文件 ({g.kind})</span>
                      <span className="text-slate-400">单份 {formatBytes(g.byteSize)} · 冗余 {formatBytes(g.wastedBytes)}</span>
                    </div>
                    {g.files.map((f: any) => (
                      <div key={f.path} className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
                        <span className="font-mono truncate select-text">{f.path}</span>
                        <button
                          onClick={() => revealPath(f.path)}
                          className="text-sky-400 hover:text-sky-300 shrink-0 flex items-center gap-1"
                        >
                          <FolderOpen className="w-3 h-3" /> 定位
                        </button>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Visual Near-Duplicate & Sharpness Keeper Finder (Perceptual dHash) */}
      <div className="p-5 bg-slate-900 border border-slate-800 rounded-2xl space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Images className="w-4 h-4 text-sky-400" />
              视觉相似照片与连拍择优 (Visual Similarity &amp; Sharpness Keeper)
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              64位感知 dHash 聚合连拍/重拍相似画面 + 拉普拉斯合焦锐度自动评选「🏆 最清晰原片」，严格只读绝不删源片。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs">
            <select
              value={similarFolder}
              onChange={(e) => setSimilarFolder(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 max-w-[170px]"
            >
              <option value="">最近 500 张照片</option>
              {photoFolders.map((f) => (
                <option key={f.value} value={f.value}>{f.value} ({f.count})</option>
              ))}
            </select>
            <select
              value={similarHamming}
              onChange={(e) => setSimilarHamming(Number(e.target.value))}
              className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200"
            >
              <option value={4}>极高相似 (dHash ≤ 4)</option>
              <option value={6}>连拍推荐 (dHash ≤ 6)</option>
              <option value={9}>宽松场景 (dHash ≤ 9)</option>
            </select>
            <button
              onClick={scanSimilarPhotos}
              disabled={scanningSimilar}
              className="px-3.5 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-black font-bold text-xs flex items-center gap-1.5 disabled:opacity-50"
            >
              {scanningSimilar ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Focus className="w-3.5 h-3.5" />}
              {scanningSimilar ? '正在计算感知指纹...' : '查找相似连拍'}
            </button>
          </div>
        </div>

        {similarData && (
          <div className="space-y-3">
            <div className="px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs flex flex-wrap items-center justify-between gap-2">
              <span className="text-slate-300">
                已扫描 <span className="font-mono text-white font-bold">{similarData.scannedCount}</span> 张（本次新计算 {similarData.newlyHashed} 张 dHash，自动缓存复用）
              </span>
              <span className="font-mono text-sky-400 font-bold">
                发现 {similarData.groupCount} 组视觉相似连拍
              </span>
            </div>

            {similarData.groups?.length === 0 ? (
              <div className="py-4 text-center text-xs text-slate-500">当前范围内未检测到高度相似的连拍组，可尝试放宽阈值至 dHash ≤ 9 或切换文件夹。</div>
            ) : (
              <div className="space-y-3 max-h-[460px] overflow-y-auto pr-1">
                {(similarData.groups || []).map((grp: any, gi: number) => (
                  <div key={grp.groupId || gi} className="p-3 rounded-xl bg-slate-950/75 border border-slate-800 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-white">
                        相似组 #{gi + 1} · <span className="text-sky-400 font-mono">{grp.count} 张</span>
                        {grp.folder ? <span className="text-slate-500 ml-2">📁 {grp.folder}</span> : null}
                      </span>
                      <span className="text-[11px] font-mono text-amber-300">最高锐度 {grp.bestSharpness}</span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                      {(grp.items || []).map((it: any) => (
                        <div
                          key={it.assetId}
                          className={`rounded-xl overflow-hidden border bg-slate-900 flex flex-col ${
                            it.isSharpest ? 'border-amber-400 ring-1 ring-amber-400/40' : 'border-slate-800'
                          }`}
                        >
                          <div className="relative h-24 bg-black overflow-hidden">
                            {it.thumbUrl ? (
                              <img src={apiUrl(it.thumbUrl)} alt={it.title} loading="lazy" className="w-full h-full object-cover" />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-slate-700"><Camera className="w-5 h-5" /></div>
                            )}
                            {it.isSharpest && (
                              <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-amber-400 text-black text-[9px] font-bold">
                                🏆 最清晰
                              </span>
                            )}
                            <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-sky-300 text-[9px] font-mono">
                              锐度 {it.sharpnessScore} · {it.similarityPct}%
                            </span>
                          </div>
                          <div className="p-2 text-[10px] space-y-1.5 flex-1 flex flex-col justify-between">
                            <div className="text-slate-200 font-mono truncate" title={it.filename}>{it.filename}</div>
                            <div className="flex items-center justify-between gap-1">
                              <button
                                onClick={() => keepAsFavorite(it.assetId)}
                                className={`flex-1 px-1.5 py-1 rounded-md font-semibold flex items-center justify-center gap-0.5 ${
                                  favSaved[it.assetId]
                                    ? 'bg-rose-500/25 text-rose-300 border border-rose-500/40'
                                    : 'bg-slate-800 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300'
                                }`}
                              >
                                <Heart className={`w-2.5 h-2.5 ${favSaved[it.assetId] ? 'fill-current' : ''}`} />
                                {favSaved[it.assetId] ? '已收藏' : '收藏'}
                              </button>
                              {it.resourceId && (
                                <button
                                  onClick={() => revealResource(it.resourceId)}
                                  title="在资源管理器定位原片"
                                  className="px-1.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-sky-300"
                                >
                                  <FolderOpen className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Online Catalog Backup ZIP */}
      <div className="p-5 bg-slate-900 border border-slate-800 rounded-2xl space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Archive className="w-4 h-4 text-emerald-400" />
              本地目录数据库在线安全快照 (Online SQLite Backup ZIP)
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              使用 SQLite 在线热备份 API 将您的观鸟名录、人工复核原型、星级收藏、影集与全文索引打包压缩至本地备份目录，随时可迁移还原。
            </p>
          </div>
          <button
            onClick={createCatalogBackup}
            disabled={creatingBackup}
            className="px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs flex items-center gap-1.5 shrink-0 disabled:opacity-50"
          >
            {creatingBackup ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Archive className="w-3.5 h-3.5" />}
            {creatingBackup ? '正在打包快照...' : '立即创建快照 ZIP'}
          </button>
        </div>

        {backups.length > 0 ? (
          <div className="divide-y divide-slate-800 rounded-xl bg-slate-950/70 border border-slate-800 px-3">
            {backups.slice(0, 6).map((b) => (
              <div key={b.filename} className="py-2 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-mono text-white truncate">{b.filename}</div>
                  <div className="text-[10px] text-slate-500">
                    {new Date(b.createdAt * 1000).toLocaleString()} · {formatBytes(b.sizeBytes)}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => restoreCatalogBackup(b.filename)}
                    disabled={!!restoringBackup}
                    title="在线恢复此目录快照（恢复前自动创建应急备份）"
                    className="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-300 font-semibold text-[11px] flex items-center gap-1 disabled:opacity-50"
                  >
                    {restoringBackup === b.filename ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                    {restoringBackup === b.filename ? '恢复中...' : '安全恢复'}
                  </button>
                  <button
                    onClick={() => revealPath(b.path)}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 text-[11px] flex items-center gap-1"
                  >
                    <FolderOpen className="w-3 h-3" /> 定位文件
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-xs text-slate-500">尚未创建目录快照。建议在完成大批量观鸟确认或影集整理后点击右上角“立即创建快照 ZIP”。</div>
        )}
      </div>

      {/* Windows Drives Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {drives.map((drive) => {
          const usedBytes = drive.totalBytes - drive.freeBytes;
          const usedPct = drive.totalBytes > 0 ? (usedBytes / drive.totalBytes) * 100 : 0;
          return (
            <div key={drive.id} className="p-5 bg-slate-900 border border-slate-800 rounded-2xl space-y-4 hover:border-sky-500/40 transition-colors shadow-lg">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-slate-800 flex items-center justify-center text-sky-400 font-bold font-mono">
                    {drive.path.replace('\\', '')}
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-white">{drive.label}</h4>
                    <span className="text-[11px] text-slate-400">{drive.type}</span>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                  {drive.filesystem}
                </span>
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between text-xs text-slate-400 font-mono">
                  <span>已用: {formatBytes(usedBytes)}</span>
                  <span>总计: {formatBytes(drive.totalBytes)}</span>
                </div>
                <div className="w-full h-2 bg-slate-950 rounded-full overflow-hidden border border-slate-800">
                  <div className="h-full bg-sky-500 rounded-full transition-all duration-500" style={{ width: `${usedPct}%` }} />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
                <span className="flex items-center gap-1 text-emerald-400">
                  <CheckCircle2 className="w-3.5 h-3.5" /> 只读保护
                </span>
                <div className="flex items-center gap-3">
                  <span>剩余: {formatBytes(drive.freeBytes)}</span>
                  <button onClick={() => addFolder(drive.path)} className="text-sky-400 hover:text-sky-300 font-semibold">
                    + 挂载入库
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
