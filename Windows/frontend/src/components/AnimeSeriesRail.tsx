import React, { useCallback, useEffect, useState } from 'react';
import {
  Tv, Play, Film, Clock, Volume2, Subtitles, Search, ExternalLink,
  FolderOpen, ChevronLeft, ChevronRight, CheckCircle2,
} from 'lucide-react';
import { apiGet, apiSend, apiUrl, buildQuery } from '../api';
import { VideoPlayer, SubtitleTrack } from './VideoPlayer';

interface Episode {
  episodeNumber: number;
  title: string;
  duration: string;
  audio: string;
  sub: string;
  season?: number;
  resourceId?: string;
  mediaUrl?: string;
  playable?: boolean;
  filename?: string;
  resumeTimeSeconds?: number;
  subtitles?: SubtitleTrack[];
}

interface AnimeSeries {
  id: string;
  title: string;
  originalTitle: string;
  creator: string;
  seasonsCount: number;
  seasons?: number[];
  episodesCount: number;
  status: string;
  genre: string;
  poster: string | null;
  plot?: string | null;
  episodes: Episode[];
}

const Poster: React.FC<{ src: string | null; className: string; alt?: string }> = ({ src, className, alt = '' }) =>
  src ? (
    <img src={apiUrl(src)} alt={alt} loading="lazy" className={className} />
  ) : (
    <div className={`${className} bg-gradient-to-br from-rose-900/60 to-slate-900 flex items-center justify-center`}>
      <Tv className="w-6 h-6 text-rose-300/60" />
    </div>
  );

interface Props {
  series?: AnimeSeries[];
}

export const AnimeSeriesRail: React.FC<Props> = () => {
  const [items, setItems] = useState<AnimeSeries[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [q, setQ] = useState('');
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [selectedSeason, setSelectedSeason] = useState<number | 'all'>('all');
  const [playingEp, setPlayingEp] = useState<Episode | null>(null);
  const [players, setPlayers] = useState<{ id: string; name: string }[]>([]);
  const [selectedPlayer, setSelectedPlayer] = useState('default');

  useEffect(() => {
    apiGet<any[]>('/api/system/players')
      .then((list) => {
        setPlayers(list);
        const pref = list.find((p) => p.id === 'mpv' || p.id === 'potplayer' || p.id === 'vlc');
        if (pref) setSelectedPlayer(pref.id);
      })
      .catch(() => {});
  }, []);

  const loadSeries = useCallback(() => {
    apiGet<any>(`/api/series${buildQuery({ q, page, pageSize: 24 })}`)
      .then((res) => {
        const list = res.items || [];
        setItems(list);
        setTotal(res.total || 0);
        setTotalPages(res.totalPages || 1);
        if (list.length && (!selectedId || !list.some((s: AnimeSeries) => s.id === selectedId))) {
          setSelectedId(list[0].id);
          setSelectedSeason('all');
        }
      })
      .catch(() => {});
  }, [q, page, selectedId]);

  useEffect(() => {
    const t = setTimeout(loadSeries, 120);
    return () => clearTimeout(t);
  }, [loadSeries]);

  const selectedSeries = items.find((x) => x.id === selectedId) || items[0];

  const launchExternal = async (ep: Episode) => {
    if (!ep.resourceId) return;
    await apiSend('POST', '/api/system/open', {
      resourceId: ep.resourceId,
      player: selectedPlayer,
      startSeconds: ep.resumeTimeSeconds || 0,
    }).catch(() => {});
  };

  const revealEp = async (ep: Episode) => {
    if (!ep.resourceId) return;
    await apiSend('POST', '/api/system/reveal', { resourceId: ep.resourceId }).catch(() => {});
  };

  const seasons = selectedSeries
    ? Array.from(new Set(selectedSeries.episodes.map((e) => e.season ?? 1))).sort((a, b) => a - b)
    : [];
  const multiSeason = seasons.length > 1;
  const visibleEpisodes = selectedSeries
    ? selectedSeries.episodes.filter((e) => selectedSeason === 'all' || (e.season ?? 1) === selectedSeason)
    : [];
  const epLabel = (ep: Episode) => (multiSeason ? `S${ep.season ?? 1}E${ep.episodeNumber}` : `#${ep.episodeNumber}`);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Tv className="w-6 h-6 text-rose-400" />
            <h2 className="text-xl font-bold text-white tracking-tight">剧集与动漫追番档案 (Anime &amp; TV Series Rail)</h2>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            多季智能分集归档 · 断点追番进度记录 · 外置播放器一键直解 · 共 {total} 部剧集
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
            <input
              value={q}
              onChange={(e) => { setQ(e.target.value); setPage(1); }}
              placeholder="搜索剧集、动漫、制作公司..."
              className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white w-56 focus:outline-none focus:border-rose-500 select-text"
            />
          </div>
          {players.length > 0 && (
            <select
              value={selectedPlayer}
              onChange={(e) => setSelectedPlayer(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200"
            >
              {players.map((pl) => (
                <option key={pl.id} value={pl.id}>{pl.name}</option>
              ))}
            </select>
          )}
        </div>
      </div>

      {!selectedSeries ? (
        <div className="py-16 text-center text-sm text-slate-500">当前筛选条件下暂无剧集。</div>
      ) : (
        <>
          {/* Hero Banner */}
          <div className="relative rounded-3xl overflow-hidden border border-slate-800 shadow-2xl bg-gradient-to-r from-slate-950 via-slate-900 to-rose-950/40 p-6 flex flex-col md:flex-row items-center gap-6">
            <Poster
              src={selectedSeries.poster}
              alt={selectedSeries.title}
              className="w-36 h-52 rounded-2xl object-cover shadow-2xl border-2 border-slate-700/80 shrink-0"
            />
            <div className="flex-1 space-y-2.5 text-center md:text-left">
              <div className="flex flex-wrap items-center justify-center md:justify-start gap-2">
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30">
                  {selectedSeries.status}
                </span>
                <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-slate-800 text-slate-300">
                  {selectedSeries.seasonsCount} 季 · {selectedSeries.episodesCount} 话
                </span>
                <span className="px-2 py-0.5 rounded text-[10px] bg-slate-800 text-slate-400">{selectedSeries.genre}</span>
              </div>
              <h3 className="text-2xl font-black text-white">{selectedSeries.title}</h3>
              <p className="text-xs text-slate-300">
                原名: <span className="italic">{selectedSeries.originalTitle}</span> · 制作: {selectedSeries.creator}
              </p>
              {selectedSeries.plot && (
                <p className="text-xs text-slate-400 max-w-2xl leading-relaxed line-clamp-3">{selectedSeries.plot}</p>
              )}
            </div>
          </div>

          {/* Series Selector Grid */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                <Film className="w-4 h-4 text-rose-400" />
                剧集列表 ({total})
              </h3>
              {totalPages > 1 && (
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <span>第 {page}/{totalPages} 页</span>
                  <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} className="p-1 rounded bg-slate-800 disabled:opacity-40"><ChevronLeft className="w-3.5 h-3.5" /></button>
                  <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages} className="p-1 rounded bg-slate-800 disabled:opacity-40"><ChevronRight className="w-3.5 h-3.5" /></button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {items.map((item) => {
                const isSelected = item.id === selectedSeries.id;
                return (
                  <div
                    key={item.id}
                    onClick={() => { setSelectedId(item.id); setSelectedSeason('all'); }}
                    className={`p-3 rounded-2xl border cursor-pointer transition-all flex items-center gap-3 ${
                      isSelected
                        ? 'bg-slate-900 border-rose-500/60 shadow-lg shadow-rose-500/10'
                        : 'bg-slate-900/40 border-slate-800/80 hover:bg-slate-900/80 hover:border-slate-700'
                    }`}
                  >
                    <Poster src={item.poster} alt={item.title} className="w-12 h-16 rounded-xl object-cover border border-slate-700 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <h4 className="text-xs font-bold text-white truncate">{item.title}</h4>
                      <p className="text-[11px] text-slate-400 truncate">{item.creator}</p>
                      <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-500">
                        <span className="font-mono text-rose-400">{item.episodesCount} 话</span>
                        <span>·</span>
                        <span>{item.seasonsCount} 季</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Season Tabs + Episodes */}
          <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 shadow-2xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Tv className="w-4 h-4 text-rose-400" />
                <h4 className="text-sm font-bold text-white">分集列表 ({visibleEpisodes.length} 集)</h4>
              </div>
              {multiSeason && (
                <div className="flex flex-wrap items-center gap-1 text-xs">
                  <button
                    onClick={() => setSelectedSeason('all')}
                    className={`px-2.5 py-1 rounded-lg ${selectedSeason === 'all' ? 'bg-rose-500 text-black font-bold' : 'bg-slate-800 text-slate-300'}`}
                  >
                    全部季
                  </button>
                  {seasons.map((s) => (
                    <button
                      key={s}
                      onClick={() => setSelectedSeason(s)}
                      className={`px-2.5 py-1 rounded-lg ${selectedSeason === s ? 'bg-rose-500 text-black font-bold' : 'bg-slate-800 text-slate-300'}`}
                    >
                      第 {s} 季
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2.5 max-h-[50vh] overflow-y-auto pr-1">
              {visibleEpisodes.map((ep) => (
                <div
                  key={ep.resourceId || `${ep.season ?? 1}-${ep.episodeNumber}`}
                  className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800/80 hover:border-rose-500/40 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-12 h-11 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center font-black text-rose-400 text-xs shrink-0">
                      {epLabel(ep)}
                    </div>
                    <div className="min-w-0">
                      <h5 className="text-xs font-bold text-white truncate flex items-center gap-2">
                        {ep.title}
                        {ep.resumeTimeSeconds && ep.resumeTimeSeconds > 5 ? (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-mono flex items-center gap-0.5">
                            <CheckCircle2 className="w-3 h-3" /> 续播 {Math.floor(ep.resumeTimeSeconds / 60)}m
                          </span>
                        ) : null}
                      </h5>
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                        <span className="flex items-center gap-1"><Clock className="w-3 h-3 text-slate-500" /> {ep.duration}</span>
                        <span className="flex items-center gap-1 text-slate-300"><Volume2 className="w-3 h-3 text-sky-400" /> {ep.audio}</span>
                        <span className="flex items-center gap-1 text-amber-300"><Subtitles className="w-3 h-3 text-amber-400" /> {ep.sub}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {ep.resourceId && (
                      <>
                        <button
                          onClick={() => revealEp(ep)}
                          title="定位文件"
                          className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => launchExternal(ep)}
                          className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300 text-xs font-semibold flex items-center gap-1"
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> 外置播放
                        </button>
                      </>
                    )}
                    <button
                      onClick={() => setPlayingEp(ep)}
                      className="px-3.5 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-black font-bold text-xs flex items-center gap-1.5"
                    >
                      <Play className="w-3.5 h-3.5 fill-black" /> 播放
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {/* Episode Modal */}
      {playingEp && selectedSeries && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4" onClick={() => setPlayingEp(null)}>
          <div
            className="bg-slate-950 border border-slate-700 max-w-5xl w-full rounded-3xl p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Tv className="w-5 h-5 text-rose-400" />
                <h4 className="text-sm font-bold text-white">正在播放: {epLabel(playingEp)} {playingEp.title}</h4>
              </div>
              <div className="flex items-center gap-2">
                {playingEp.resourceId && (
                  <button
                    onClick={() => launchExternal(playingEp)}
                    className="text-xs px-3 py-1 rounded-lg bg-sky-500 text-black font-bold flex items-center gap-1"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> 外置播放器打开
                  </button>
                )}
                <button
                  onClick={() => setPlayingEp(null)}
                  className="text-xs px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-400 hover:text-white"
                >
                  关闭
                </button>
              </div>
            </div>

            <div className="aspect-video bg-black rounded-2xl flex items-center justify-center border border-slate-800 relative overflow-hidden">
              {playingEp.playable && playingEp.mediaUrl && playingEp.resourceId ? (
                <VideoPlayer
                  mediaUrl={playingEp.mediaUrl}
                  resourceId={playingEp.resourceId}
                  assetId={selectedSeries.id}
                  subtitles={playingEp.subtitles}
                />
              ) : (
                <div className="relative z-10 text-center space-y-3 p-6">
                  <button
                    onClick={() => launchExternal(playingEp)}
                    className="w-14 h-14 rounded-full bg-rose-500 text-black flex items-center justify-center mx-auto hover:scale-105 transition-transform"
                  >
                    <Play className="w-7 h-7 fill-black ml-1" />
                  </button>
                  <p className="text-xs text-slate-300 font-mono">
                    {playingEp.mediaUrl
                      ? `${playingEp.filename || '当前分集'} 为 MKV/非原生封装，点击上方一键使用外置播放器原画播放。`
                      : '演示剧集 — 添加本地剧集目录即可播放。'}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
export default AnimeSeriesRail;
