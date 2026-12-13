import React, { useCallback, useEffect, useState } from 'react';
import {
  Play, Film, Clock, Sparkles, Volume2, ShieldCheck, X, Search, Star, Heart,
  FolderOpen, ExternalLink, Sliders, ChevronLeft, ChevronRight, RotateCcw, Eye, Info, Layers,
} from 'lucide-react';
import { apiGet, apiSend, apiUrl, buildQuery, formatBytes } from '../api';
import { VideoPlayer, SubtitleTrack } from './VideoPlayer';

interface Scene {
  timestamp: string;
  timestampSeconds?: number;
  title: string;
  mood: string;
}

interface EditionRef {
  assetId: string;
  resourceId?: string;
  edition?: string;
  quality?: string;
  hdr?: string | null;
  container?: string;
  filename?: string;
}

interface FilmItem {
  assetId: string;
  title: string;
  year: number | null;
  edition: string;
  quality: string;
  hdr: string | null;
  audio: string | null;
  plot: string;
  poster: string | null;
  scenes: Scene[];
  directors?: string[];
  actors?: string[];
  genres?: string[];
  resourceId?: string;
  mediaUrl?: string;
  playable?: boolean;
  container?: string;
  duration?: string | null;
  filename?: string;
  folder?: string;
  sizeBytes?: number;
  isCameraClip?: boolean;
  hasNfo?: boolean;
  userRating?: number;
  favorite?: boolean;
  watched?: boolean;
  resumeTimeSeconds?: number;
  alternateEditions?: EditionRef[];
  subtitles?: (SubtitleTrack & { cues: number })[];
  isSample?: boolean;
}

interface ExternalPlayer {
  id: string;
  name: string;
  path: string | null;
  supportsSeek: boolean;
}

const secondsOf = (scene: Scene) => {
  if (scene.timestampSeconds != null) return scene.timestampSeconds;
  const [h, m, s] = scene.timestamp.split(':').map(Number);
  return (h || 0) * 3600 + (m || 0) * 60 + (s || 0);
};

const yearSuffix = (y: number | null) => (y ? ` (${y})` : '');

interface Props {
  films?: FilmItem[];
  onSendToTranscoder?: (item: { resourceId: string; assetId: string; title: string; presetId?: string }) => void;
  onLibraryChanged?: () => void;
}

export const TactileCinemaRail: React.FC<Props> = ({ onSendToTranscoder, onLibraryChanged }) => {
  const [items, setItems] = useState<FilmItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);

  // Filters
  const [q, setQ] = useState('');
  const [clipFilter, setClipFilter] = useState<'all' | 'movies' | 'clips'>('all');
  const [rootId, setRootId] = useState('');
  const [container, setContainer] = useState('');
  const [quality, setQuality] = useState('');
  const [playableOnly, setPlayableOnly] = useState(false);
  const [hasNfo, setHasNfo] = useState(false);
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [sort, setSort] = useState('date_desc');

  const [facets, setFacets] = useState<any>({});
  const [players, setPlayers] = useState<ExternalPlayer[]>([]);
  const [selectedPlayer, setSelectedPlayer] = useState('default');

  // Modal state
  const [selectedFilm, setSelectedFilm] = useState<FilmItem | null>(null);
  const [activeTimestamp, setActiveTimestamp] = useState<string>('00:00:00');
  const [seekTo, setSeekTo] = useState<{ seconds: number; nonce: number } | null>(null);
  const [probeInfo, setProbeInfo] = useState<any>(null);
  const [probeLoading, setProbeLoading] = useState(false);
  const [indexingSub, setIndexingSub] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    apiGet<any>('/api/facets').then(setFacets).catch(() => {});
    apiGet<ExternalPlayer[]>('/api/system/players')
      .then((list) => {
        setPlayers(list);
        const preferred = list.find((p) => p.id === 'mpv' || p.id === 'potplayer' || p.id === 'vlc');
        if (preferred) setSelectedPlayer(preferred.id);
      })
      .catch(() => {});
  }, []);

  const loadFilms = useCallback(() => {
    setLoading(true);
    const qs = buildQuery({
      q, clipFilter, rootId, container, quality,
      playable: playableOnly || undefined,
      hasNfo: hasNfo || undefined,
      favorite: favoriteOnly || undefined,
      sort, page, pageSize: 48,
    });
    apiGet<any>(`/api/films${qs}`)
      .then((res) => {
        setItems(res.items || []);
        setTotal(res.total || 0);
        setTotalPages(res.totalPages || 1);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [q, clipFilter, rootId, container, quality, playableOnly, hasNfo, favoriteOnly, sort, page]);

  useEffect(() => {
    const t = setTimeout(loadFilms, 120);
    return () => clearTimeout(t);
  }, [loadFilms]);

  // Fetch real ffprobe stream info when opening a film modal
  useEffect(() => {
    setProbeInfo(null);
    if (!selectedFilm?.resourceId) return;
    let cancelled = false;
    setProbeLoading(true);
    apiGet<any>(`/api/media/probe?id=${encodeURIComponent(selectedFilm.resourceId)}`)
      .then((d) => !cancelled && setProbeInfo(d))
      .catch(() => {})
      .finally(() => !cancelled && setProbeLoading(false));
    return () => { cancelled = true; };
  }, [selectedFilm?.resourceId]);

  const updateCuration = async (film: FilmItem, patch: Record<string, unknown>) => {
    try {
      const updated = await apiSend<any>('POST', '/api/curation', { assetId: film.assetId, ...patch });
      const apply = (it: FilmItem) =>
        it.assetId === film.assetId
          ? { ...it, userRating: updated.rating, favorite: updated.favorite, watched: updated.watched }
          : it;
      setItems((prev) => prev.map(apply));
      setSelectedFilm((prev) => (prev ? apply(prev) : prev));
      onLibraryChanged?.();
    } catch {
      /* ignore */
    }
  };

  const launchExternal = async (resId?: string, startSeconds = 0) => {
    if (!resId) return;
    try {
      const res = await apiSend<any>('POST', '/api/system/open', {
        resourceId: resId,
        player: selectedPlayer,
        startSeconds,
      });
      setToast(`已调用 ${res.player} 播放`);
      setTimeout(() => setToast(null), 2500);
    } catch (e: any) {
      setToast(e.message);
    }
  };

  const revealFile = async (resId?: string) => {
    if (!resId) return;
    try {
      await apiSend('POST', '/api/system/reveal', { resourceId: resId });
      setToast('已在 Windows 资源管理器中定位文件');
      setTimeout(() => setToast(null), 2000);
    } catch (e: any) {
      setToast(e.message);
    }
  };

  const indexEmbeddedSubtitles = async (streamIndex = 0) => {
    if (!selectedFilm?.resourceId) return;
    setIndexingSub(true);
    try {
      const res = await apiSend<any>('POST', '/api/subtitles/index-embedded', {
        assetId: selectedFilm.assetId,
        resourceId: selectedFilm.resourceId,
        stream: streamIndex,
      });
      if (Array.isArray(res.scenes) && res.scenes.length > 0) {
        setSelectedFilm((cur) => (cur ? { ...cur, scenes: res.scenes } : cur));
      }
      setToast(`已从内封字幕轨抽取 ${res.cuesIndexed} 条台词并写入 FTS5 全局金句检索库`);
      onLibraryChanged?.();
      setTimeout(() => setToast(null), 4000);
    } catch (e: any) {
      setToast(`内封字幕抽取失败: ${e.message}`);
    } finally {
      setIndexingSub(false);
    }
  };

  const canPlay = !!(selectedFilm?.playable && selectedFilm.mediaUrl && selectedFilm.resourceId);
  const hasFilters = !!(q || clipFilter !== 'all' || rootId || container || quality || playableOnly || hasNfo || favoriteOnly);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Film className="w-5 h-5 text-sky-400" />
            电影原盘与本地影像库 (Tactile Cinema Rail)
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            全库分页检索 · 电影/相机素材智能区分 · 多版本剪辑切换 · FFprobe 实时流分析 · 外置播放器一键联动 · 共 {total.toLocaleString()} 部
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <select
            value={sort}
            onChange={(e) => { setSort(e.target.value); setPage(1); }}
            className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-200"
          >
            <option value="date_desc">按最近修改时间</option>
            <option value="year_desc">按上映年份</option>
            <option value="title_asc">按片名 A-Z</option>
            <option value="size_desc">按文件体积 (最大优先)</option>
            <option value="rating_desc">按个人评分优先</option>
          </select>
          {hasFilters && (
            <button
              onClick={() => {
                setQ(''); setClipFilter('all'); setRootId(''); setContainer('');
                setQuality(''); setPlayableOnly(false); setHasNfo(false); setFavoriteOnly(false); setPage(1);
              }}
              className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" /> 重置
            </button>
          )}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="p-3.5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
            <input
              value={q}
              onChange={(e) => { setQ(e.target.value); setPage(1); }}
              placeholder="搜索片名、导演、演员、剧情、文件名..."
              className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-white focus:outline-none focus:border-sky-500 select-text"
            />
          </div>

          <div className="flex items-center bg-slate-950 border border-slate-800 rounded-xl p-0.5 text-[11px]">
            {([
              ['all', `全部 (${(facets.movieCount || 0) + (facets.clipCount || 0) || total})`],
              ['movies', `电影影片 (${facets.movieCount || (clipFilter === 'all' ? total : 0)})`],
              ['clips', `相机视频素材 (${facets.clipCount ?? 0})`],
            ] as const).map(([val, lbl]) => (
              <button
                key={val}
                onClick={() => { setClipFilter(val); setPage(1); }}
                className={`px-2.5 py-1 rounded-lg transition-colors ${
                  clipFilter === val ? 'bg-sky-500 text-black font-bold' : 'text-slate-400 hover:text-white'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {(facets.roots || []).length > 1 && (
            <select
              value={rootId}
              onChange={(e) => { setRootId(e.target.value); setPage(1); }}
              className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200 max-w-[170px]"
            >
              <option value="">全部媒体根目录</option>
              {facets.roots.map((r: any) => (
                <option key={r.id} value={r.id}>{r.path}</option>
              ))}
            </select>
          )}

          <select
            value={container}
            onChange={(e) => { setContainer(e.target.value); setPage(1); }}
            className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200"
          >
            <option value="">全部封装</option>
            {(facets.filmContainers || []).map((c: any) => (
              <option key={c.value} value={c.value}>{c.value} ({c.count})</option>
            ))}
          </select>

          <select
            value={quality}
            onChange={(e) => { setQuality(e.target.value); setPage(1); }}
            className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-200"
          >
            <option value="">全部画质</option>
            {(facets.filmQualities || []).map((qItem: any) => (
              <option key={qItem.value} value={qItem.value}>{qItem.value} ({qItem.count})</option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            {[
              { label: '▶ 浏览器直播 (MP4/WebM)', active: playableOnly, toggle: () => { setPlayableOnly(!playableOnly); setPage(1); }, cls: 'bg-emerald-500 text-black' },
              { label: '📄 含 Kodi NFO', active: hasNfo, toggle: () => { setHasNfo(!hasNfo); setPage(1); }, cls: 'bg-sky-500 text-black' },
              { label: '♥ 仅收藏', active: favoriteOnly, toggle: () => { setFavoriteOnly(!favoriteOnly); setPage(1); }, cls: 'bg-rose-500 text-white' },
            ].map((p) => (
              <button
                key={p.label}
                onClick={p.toggle}
                className={`px-2.5 py-1 rounded-full font-semibold border ${
                  p.active ? `${p.cls} border-transparent` : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {players.length > 0 && (
            <div className="flex items-center gap-1.5 text-slate-400">
              <span>外置播放器:</span>
              <select
                value={selectedPlayer}
                onChange={(e) => setSelectedPlayer(e.target.value)}
                className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 text-[11px]"
              >
                {players.map((pl) => (
                  <option key={pl.id} value={pl.id}>{pl.name}</option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Film Grid */}
      {loading && items.length === 0 ? (
        <div className="py-16 text-center text-sm text-slate-400">正在载入影片库...</div>
      ) : items.length === 0 ? (
        <div className="py-16 text-center text-sm text-slate-500">当前筛选条件下没有匹配的影片。</div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-4">
          {items.map((film) => (
            <div
              key={film.assetId}
              onClick={() => {
                setSelectedFilm(film);
                setActiveTimestamp(film.scenes[0]?.timestamp || '00:00:00');
                setSeekTo(null);
              }}
              className="group relative bg-slate-900/90 border border-slate-800 hover:border-sky-500/60 rounded-2xl overflow-hidden cursor-pointer transition-all duration-200 hover:shadow-2xl hover:shadow-sky-500/10 hover:-translate-y-0.5"
            >
              <div className="aspect-[2/3] w-full overflow-hidden relative bg-slate-950">
                {film.poster ? (
                  <img
                    src={apiUrl(film.poster)}
                    alt={film.title}
                    loading="lazy"
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                ) : (
                  <div className="w-full h-full bg-gradient-to-br from-slate-800 to-slate-950 flex items-center justify-center">
                    <Film className="w-10 h-10 text-slate-700" />
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/30 to-transparent" />

                <div className="absolute top-2.5 left-2.5 flex flex-wrap gap-1">
                  <span className="px-1.5 py-0.5 bg-sky-500/90 text-black font-bold text-[9px] rounded uppercase">
                    {film.quality}
                  </span>
                  {film.hdr && (
                    <span className="px-1.5 py-0.5 bg-amber-500/90 text-black font-bold text-[9px] rounded uppercase">
                      {film.hdr}
                    </span>
                  )}
                  {film.container && (
                    <span className="px-1.5 py-0.5 bg-black/75 text-slate-200 font-mono text-[9px] rounded border border-slate-700">
                      {film.container}
                    </span>
                  )}
                </div>

                {film.alternateEditions && film.alternateEditions.length > 1 && (
                  <div className="absolute top-2.5 right-2.5 px-1.5 py-0.5 rounded-full bg-purple-500/90 text-white text-[9px] font-bold flex items-center gap-0.5">
                    <Layers className="w-2.5 h-2.5" /> {film.alternateEditions.length}版
                  </div>
                )}

                <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                  <div className="w-12 h-12 rounded-full bg-sky-500/90 text-black flex items-center justify-center shadow-lg">
                    <Play className="w-5 h-5 fill-current ml-0.5" />
                  </div>
                </div>

                <div className="absolute bottom-2.5 left-2.5 right-2.5 space-y-1">
                  <h3 className="text-sm font-bold text-white group-hover:text-sky-300 line-clamp-2 leading-tight">
                    {film.title}{yearSuffix(film.year)}
                  </h3>
                  <div className="flex items-center justify-between text-[10px] text-slate-300">
                    <span className="truncate flex items-center gap-1">
                      <Volume2 className="w-3 h-3 text-slate-400 shrink-0" />
                      {film.audio || formatBytes(film.sizeBytes) || '—'}
                    </span>
                    <span className="shrink-0 flex items-center gap-1">
                      {film.favorite && <Heart className="w-3 h-3 text-rose-400 fill-rose-400" />}
                      {film.userRating ? <span className="text-amber-400 font-mono">★{film.userRating}</span> : null}
                      {film.watched && <Eye className="w-3 h-3 text-emerald-400" />}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-2 border-t border-slate-800 text-xs text-slate-400">
          <span>
            显示第 {(page - 1) * 48 + 1}–{Math.min(page * 48, total)} 部 · 共 {total.toLocaleString()} 部 (第 {page} / {totalPages} 页)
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

      {/* Integrated Cinema Player, Multi-Edition & FFprobe Modal */}
      {selectedFilm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-4" onClick={() => setSelectedFilm(null)}>
          <div
            className="relative w-full max-w-6xl bg-slate-900 border border-slate-700/80 rounded-2xl overflow-hidden shadow-2xl flex flex-col max-h-[92vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800 bg-slate-950/70 gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Film className="w-5 h-5 text-sky-400 shrink-0" />
                <h3 className="text-base font-bold text-white truncate">
                  {selectedFilm.title}{yearSuffix(selectedFilm.year)} — <span className="text-sky-400">{selectedFilm.edition}</span>
                </h3>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {selectedFilm.resourceId && (
                  <>
                    <button
                      onClick={() => launchExternal(selectedFilm.resourceId, selectedFilm.resumeTimeSeconds || 0)}
                      className="px-3 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-black font-bold text-xs flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      用 {players.find((p) => p.id === selectedPlayer)?.name || '系统播放器'} 播放
                    </button>
                    {onSendToTranscoder && (
                      <button
                        onClick={() => {
                          onSendToTranscoder({
                            resourceId: selectedFilm.resourceId!,
                            assetId: selectedFilm.assetId,
                            title: selectedFilm.title,
                            presetId: selectedFilm.playable ? 'p_1080p_hevc' : 'p_remux_mp4',
                          });
                          setSelectedFilm(null);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-orange-500/20 hover:bg-orange-500/30 border border-orange-500/40 text-orange-300 font-semibold text-xs flex items-center gap-1.5"
                      >
                        <Sliders className="w-3.5 h-3.5" /> {selectedFilm.playable ? '转码压制' : '无损转 MP4'}
                      </button>
                    )}
                    <button
                      onClick={() => revealFile(selectedFilm.resourceId)}
                      className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs flex items-center gap-1"
                    >
                      <FolderOpen className="w-3.5 h-3.5" /> 定位文件
                    </button>
                  </>
                )}
                <button
                  onClick={() => setSelectedFilm(null)}
                  className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-300 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {toast && (
              <div className="px-5 py-1.5 bg-sky-500/20 text-sky-300 text-xs border-b border-sky-500/30">{toast}</div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 p-5 overflow-y-auto">
              {/* Player & Metadata */}
              <div className="lg:col-span-8 space-y-4">
                <div className="aspect-video w-full bg-black rounded-xl overflow-hidden relative flex items-center justify-center border border-slate-800">
                  {canPlay ? (
                    <VideoPlayer
                      mediaUrl={selectedFilm.mediaUrl!}
                      resourceId={selectedFilm.resourceId!}
                      assetId={selectedFilm.assetId}
                      poster={selectedFilm.poster}
                      subtitles={selectedFilm.subtitles}
                      embeddedSubtitles={(probeInfo?.subtitles || [])
                        .map((s: any, idx: number) => ({
                          streamIndex: idx,
                          codec: String(s.codec || '').toLowerCase(),
                          label: `${s.title || s.language || `Track ${idx + 1}`} (${s.codec || 'SUB'})`,
                        }))
                        .filter((s: any) => ['subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt', 'text'].some((c) => s.codec.includes(c)))
                        .slice(0, 4)}
                      seekTo={seekTo}
                    />
                  ) : (
                    <>
                      {selectedFilm.poster && (
                        <img src={apiUrl(selectedFilm.poster)} alt={selectedFilm.title} className="w-full h-full object-cover brightness-40" />
                      )}
                      <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 bg-black/50 space-y-3">
                        <button
                          onClick={() => launchExternal(selectedFilm.resourceId, selectedFilm.resumeTimeSeconds || 0)}
                          className="w-16 h-16 rounded-full bg-sky-500 hover:bg-sky-400 text-black flex items-center justify-center shadow-xl hover:scale-105 transition-transform"
                        >
                          <Play className="w-8 h-8 fill-current ml-1" />
                        </button>
                        <div className="text-xs text-slate-200 max-w-md">
                          {selectedFilm.mediaUrl
                            ? `${selectedFilm.container} 容器建议使用外置播放器直解（上方一键调用 ${players.find((p) => p.id === selectedPlayer)?.name || '系统播放器'}），或点击“无损转 MP4”立即在本地无损封装。`
                            : 'Sample 演示条目 — 添加本地影视文件夹后即可直接播放。'}
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* Rating / Favorite / Watched Bar */}
                <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="text-slate-400 mr-1">我的评分:</span>
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        onClick={() => updateCuration(selectedFilm, { rating: selectedFilm.userRating === star ? 0 : star })}
                      >
                        <Star className={`w-4 h-4 ${star <= (selectedFilm.userRating || 0) ? 'text-amber-400 fill-amber-400' : 'text-slate-600 hover:text-amber-300'}`} />
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => updateCuration(selectedFilm, { favorite: !selectedFilm.favorite })}
                      className={`px-3 py-1 rounded-lg font-semibold flex items-center gap-1 ${
                        selectedFilm.favorite ? 'bg-rose-500 text-white' : 'bg-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      <Heart className={`w-3.5 h-3.5 ${selectedFilm.favorite ? 'fill-current' : ''}`} />
                      {selectedFilm.favorite ? '已收藏' : '收藏'}
                    </button>
                    <button
                      onClick={() => updateCuration(selectedFilm, { watched: !selectedFilm.watched })}
                      className={`px-3 py-1 rounded-lg font-semibold flex items-center gap-1 ${
                        selectedFilm.watched ? 'bg-emerald-500 text-black' : 'bg-slate-800 text-slate-300 hover:text-white'
                      }`}
                    >
                      <Eye className="w-3.5 h-3.5" />
                      {selectedFilm.watched ? '已看完' : '标记已看'}
                    </button>
                  </div>
                </div>

                {/* Real FFprobe Technical Media Specs */}
                {(probeInfo || probeLoading) && (
                  <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2 text-xs">
                    <div className="text-[11px] uppercase text-sky-400 font-bold flex items-center gap-1.5">
                      <Info className="w-3.5 h-3.5" />
                      FFprobe 实时媒体流规格
                    </div>
                    {probeLoading ? (
                      <div className="text-slate-500">正在探测视频编码与音轨...</div>
                    ) : probeInfo && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[11px]">
                        <div>
                          <div className="text-slate-500">时长 / 体积</div>
                          <div className="text-white font-mono">{probeInfo.durationDisplay || '—'} · {formatBytes(probeInfo.sizeBytes)}</div>
                        </div>
                        <div>
                          <div className="text-slate-500">视频轨</div>
                          <div className="text-white font-mono">
                            {probeInfo.video?.[0]
                              ? `${probeInfo.video[0].codec} ${probeInfo.video[0].width}×${probeInfo.video[0].height}${probeInfo.video[0].fps ? ` @${probeInfo.video[0].fps}` : ''}`
                              : '—'}
                          </div>
                        </div>
                        <div>
                          <div className="text-slate-500">HDR / 色彩</div>
                          <div className="text-amber-300 font-mono">{probeInfo.video?.[0]?.hdr || probeInfo.video?.[0]?.pixFmt || 'SDR'}</div>
                        </div>
                        <div>
                          <div className="text-slate-500">音轨 / 内封字幕</div>
                          <div className="text-white font-mono">
                            {probeInfo.audio?.length || 0} 音轨 ({probeInfo.audio?.[0]?.codec || '—'}) · {probeInfo.subtitles?.length || 0} 字幕
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Plot Synopsis */}
                <div className="p-4 bg-slate-950/60 rounded-xl border border-slate-800/80 space-y-1.5 text-xs">
                  <div className="text-[11px] uppercase text-slate-400 font-semibold">Kodi NFO 简介与演职表</div>
                  <p className="text-slate-300 leading-relaxed">{selectedFilm.plot || '当前影片目录下未发现 NFO 简介文件。'}</p>
                  {selectedFilm.directors?.length ? <div className="text-slate-400">导演: <span className="text-slate-200">{selectedFilm.directors.join(', ')}</span></div> : null}
                  {selectedFilm.actors?.length ? <div className="text-slate-400">主演: <span className="text-slate-200">{selectedFilm.actors.join(', ')}</span></div> : null}
                  {selectedFilm.filename && (
                    <div className="text-[11px] text-slate-500 font-mono truncate pt-1">
                      {selectedFilm.folder ? `${selectedFilm.folder} / ` : ''}{selectedFilm.filename}
                    </div>
                  )}
                </div>
              </div>

              {/* Right: Multi-Edition Cut Switcher + Subtitle Scenes */}
              <div className="lg:col-span-4 space-y-4">
                {selectedFilm.alternateEditions && selectedFilm.alternateEditions.length > 1 && (
                  <div className="p-4 rounded-xl bg-purple-950/20 border border-purple-500/30 space-y-2">
                    <div className="text-xs font-bold text-purple-300 flex items-center gap-1.5">
                      <Layers className="w-4 h-4" /> 同片多版本切换 ({selectedFilm.alternateEditions.length})
                    </div>
                    <div className="space-y-1.5">
                      {selectedFilm.alternateEditions.map((ed) => {
                        const isCur = ed.assetId === selectedFilm.assetId;
                        return (
                          <button
                            key={ed.assetId}
                            onClick={() => {
                              const found = items.find((x) => x.assetId === ed.assetId);
                              if (found) setSelectedFilm(found);
                            }}
                            className={`w-full p-2.5 rounded-lg border text-left text-xs transition-colors ${
                              isCur
                                ? 'bg-purple-500/20 border-purple-400 text-white'
                                : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-purple-500/40'
                            }`}
                          >
                            <div className="font-semibold">{ed.edition} · {ed.quality} {ed.hdr || ''}</div>
                            <div className="text-[10px] text-slate-400 font-mono truncate">{ed.filename}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-bold text-white flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-amber-400" />
                      字幕关键台词与跳转点 ({selectedFilm.scenes.length})
                    </h4>
                    {(() => {
                      const textSubs = (probeInfo?.subtitles || [])
                        .map((s: any, idx: number) => ({ idx, codec: String(s.codec || '').toLowerCase() }))
                        .filter((s: any) => ['subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt', 'text'].some((c) => s.codec.includes(c)));
                      if (!textSubs.length) return null;
                      return (
                        <button
                          onClick={() => indexEmbeddedSubtitles(textSubs[0].idx)}
                          disabled={indexingSub}
                          title="调用本地 FFmpeg 抽取 MKV/MP4 内封文字字幕并建立 FTS5 全文检索索引"
                          className="px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-300 text-[10px] font-semibold shrink-0 disabled:opacity-50"
                        >
                          {indexingSub ? '正在抽取入库...' : '提取内封字幕至台词库'}
                        </button>
                      );
                    })()}
                  </div>

                  <div className="space-y-2 max-h-[45vh] overflow-y-auto pr-1">
                    {selectedFilm.scenes.length === 0 && (
                      <p className="text-xs text-slate-500">当前影片旁未检测到外挂 .srt / .ass 字幕文件。</p>
                    )}
                    {selectedFilm.scenes.map((scene, idx) => (
                      <div
                        key={idx}
                        onClick={() => {
                          setActiveTimestamp(scene.timestamp);
                          if (canPlay) setSeekTo({ seconds: secondsOf(scene), nonce: Date.now() });
                          else if (selectedFilm.resourceId) launchExternal(selectedFilm.resourceId, secondsOf(scene));
                        }}
                        className={`p-3 rounded-xl border cursor-pointer transition-all ${
                          activeTimestamp === scene.timestamp
                            ? 'bg-sky-500/10 border-sky-500/80'
                            : 'bg-slate-950/50 border-slate-800 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1">
                          <span className="font-mono text-xs font-semibold text-sky-400 flex items-center gap-1">
                            <Clock className="w-3 h-3" /> [{scene.timestamp}]
                          </span>
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300">{scene.mood}</span>
                        </div>
                        <div className="text-xs text-white">{scene.title}</div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl text-[11px] text-slate-400 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>ADR-001 只读保障：断点进度、评分与流分析均仅缓存于本地 SSD 目录。</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
