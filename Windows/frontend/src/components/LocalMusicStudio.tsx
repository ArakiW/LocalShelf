import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Music, Play, Pause, SkipForward, SkipBack, Volume2, Disc, ListMusic,
  Search, Shuffle, Repeat, Heart, ExternalLink, ChevronLeft, ChevronRight,
} from 'lucide-react';
import { apiGet, apiSend, apiUrl, buildQuery } from '../api';

interface Track {
  trackNo: number;
  title: string;
  artist: string;
  duration: string;
  sampleRate: string;
  bitDepth: string;
  durationSeconds?: number | null;
  resourceId?: string;
  mediaUrl?: string;
  playable?: boolean;
  format?: string;
}

interface Album {
  id: string;
  title: string;
  artist: string;
  year: number | null;
  genre: string;
  format: string;
  cover: string | null;
  favorite?: boolean;
  tracks: Track[];
}

export interface NowPlayingState {
  trackTitle: string;
  artist: string;
  albumTitle: string;
  cover: string | null;
  format: string;
  isPlaying: boolean;
  position: number;
  length: number;
}

export interface MusicController {
  togglePlay: () => void;
  next: () => void;
  prev: () => void;
  stop: () => void;
}

interface Props {
  albums?: Album[];
  onNowPlayingChange?: (state: NowPlayingState | null) => void;
  controllerRef?: React.MutableRefObject<MusicController | null>;
}

export const LocalMusicStudio: React.FC<Props> = ({ onNowPlayingChange, controllerRef }) => {
  const [albums, setAlbums] = useState<Album[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [q, setQ] = useState('');
  const [fmtFilter, setFmtFilter] = useState('');
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [facets, setFacets] = useState<any>({});

  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [currentTrackIndex, setCurrentTrackIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [shuffle, setShuffle] = useState<boolean>(false);
  const [repeatMode, setRepeatMode] = useState<'off' | 'all' | 'one'>('all');
  const [volume, setVolume] = useState<number>(85);
  const [position, setPosition] = useState(0);
  const [length, setLength] = useState(0);
  const [playError, setPlayError] = useState<string | null>(null);
  const [bars, setBars] = useState<number[]>(Array(16).fill(12));

  const audioRef = useRef<HTMLAudioElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceAttachedRef = useRef<boolean>(false);

  useEffect(() => {
    apiGet<any>('/api/facets').then(setFacets).catch(() => {});
  }, []);

  const loadAlbums = useCallback(() => {
    apiGet<any>(`/api/albums${buildQuery({ q, format: fmtFilter, favorite: favoriteOnly || undefined, page, pageSize: 24 })}`)
      .then((res) => {
        const list = res.items || [];
        setAlbums(list);
        setTotal(res.total || 0);
        setTotalPages(res.totalPages || 1);
        if (list.length && (!selectedId || !list.some((a: Album) => a.id === selectedId))) {
          setSelectedId(list[0].id);
          setCurrentTrackIndex(0);
        }
      })
      .catch(() => {});
  }, [q, fmtFilter, favoriteOnly, page, selectedId]);

  useEffect(() => {
    const t = setTimeout(loadAlbums, 120);
    return () => clearTimeout(t);
  }, [loadAlbums]);

  const selectedAlbum = albums.find((a) => a.id === selectedId) || albums[0];
  const activeTrack = selectedAlbum?.tracks[currentTrackIndex] || selectedAlbum?.tracks[0];
  const src = activeTrack?.playable && activeTrack.mediaUrl ? apiUrl(activeTrack.mediaUrl) : '';

  // Attach real Web Audio API AnalyserNode for genuine live spectrum visualization
  const ensureAnalyser = () => {
    const el = audioRef.current;
    if (!el || sourceAttachedRef.current) return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      const source = ctx.createMediaElementSource(el);
      source.connect(analyser);
      analyser.connect(ctx.destination);
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
      sourceAttachedRef.current = true;
    } catch {
      /* fallback animation if browser blocks AudioContext */
    }
  };

  useEffect(() => {
    if (!isPlaying) {
      setBars(Array(16).fill(12));
      return;
    }
    let raf = 0;
    const data = new Uint8Array(32);
    const loop = () => {
      if (analyserRef.current && src) {
        analyserRef.current.getByteFrequencyData(data);
        setBars(Array.from({ length: 16 }, (_, i) => Math.max(12, Math.round((data[i] / 255) * 100))));
      } else {
        const t = Date.now() / 180;
        setBars(Array.from({ length: 16 }, (_, i) => Math.round(25 + Math.abs(Math.sin(t + i * 0.7)) * 65)));
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, src]);

  useEffect(() => {
    const el = audioRef.current;
    setPosition(0);
    setLength(activeTrack?.durationSeconds || 0);
    setPlayError(null);
    if (!el) return;
    if (!src) {
      el.removeAttribute('src');
      el.load();
      return;
    }
    el.src = src;
    if (isPlaying) {
      ensureAnalyser();
      audioCtxRef.current?.resume().catch(() => {});
      el.play().catch((e) => setPlayError(String(e?.message || e)));
    }
  }, [src]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !src) return;
    if (isPlaying) {
      ensureAnalyser();
      audioCtxRef.current?.resume().catch(() => {});
      el.play().catch((e) => setPlayError(String(e?.message || e)));
    } else {
      el.pause();
    }
  }, [isPlaying]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume / 100;
  }, [volume]);

  const toggleFavorite = async (album: Album) => {
    const updated = await apiSend<any>('POST', '/api/curation', { assetId: album.id, favorite: !album.favorite }).catch(() => null);
    if (updated) {
      setAlbums((prev) => prev.map((a) => (a.id === album.id ? { ...a, favorite: updated.favorite } : a)));
    }
  };

  const handleNext = () => {
    if (!selectedAlbum) return;
    const n = selectedAlbum.tracks.length;
    if (shuffle && n > 1) {
      setCurrentTrackIndex(Math.floor(Math.random() * n));
    } else {
      setCurrentTrackIndex((prev) => (prev + 1) % n);
    }
  };

  const handlePrev = () => {
    if (!selectedAlbum) return;
    const n = selectedAlbum.tracks.length;
    setCurrentTrackIndex((prev) => (prev - 1 + n) % n);
  };

  const fmt = (sec: number) => {
    const t = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const ss = String(t % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${String(m).padStart(2, '0')}:${ss}`;
  };

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = audioRef.current;
    if (!el || !src || !length) return;
    const rect = e.currentTarget.getBoundingClientRect();
    el.currentTime = ((e.clientX - rect.left) / rect.width) * length;
  };

  const openExternal = async (resId?: string) => {
    if (!resId) return;
    await apiSend('POST', '/api/system/open', { resourceId: resId, player: 'default' }).catch(() => {});
  };

  const progressPct = length ? Math.min(100, (position / length) * 100) : 0;

  // Expose live transport controller & playback state to App.tsx persistent mini-player
  useEffect(() => {
    if (controllerRef) {
      controllerRef.current = {
        togglePlay: () => setIsPlaying((p) => !p),
        next: handleNext,
        prev: handlePrev,
        stop: () => {
          setIsPlaying(false);
          if (audioRef.current) audioRef.current.pause();
          onNowPlayingChange?.(null);
        },
      };
    }
  });

  useEffect(() => {
    if (!onNowPlayingChange) return;
    if (!selectedAlbum || !activeTrack || (!isPlaying && position === 0)) {
      return;
    }
    onNowPlayingChange({
      trackTitle: activeTrack.title,
      artist: activeTrack.artist,
      albumTitle: selectedAlbum.title,
      cover: selectedAlbum.cover,
      format: `${activeTrack.sampleRate} · ${activeTrack.bitDepth}`,
      isPlaying,
      position,
      length,
    });
  }, [selectedAlbum, activeTrack, isPlaying, position, length, onNowPlayingChange]);

  return (
    <div className="space-y-6">
      <audio
        ref={audioRef}
        crossOrigin="anonymous"
        preload="metadata"
        onTimeUpdate={(e) => setPosition(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => isFinite(e.currentTarget.duration) && setLength(e.currentTarget.duration)}
        onEnded={() => {
          if (!selectedAlbum) return;
          if (repeatMode === 'one' && audioRef.current) {
            audioRef.current.currentTime = 0;
            audioRef.current.play().catch(() => {});
          } else if (shuffle || currentTrackIndex < selectedAlbum.tracks.length - 1 || repeatMode === 'all') {
            handleNext();
          } else {
            setIsPlaying(false);
          }
        }}
        onError={() => src && setPlayError('此音频格式需通过系统播放器解码。')}
      />

      {/* Header + Search/Filter */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Music className="w-6 h-6 text-amber-400" />
            <h2 className="text-xl font-bold text-white tracking-tight">黑胶与本地无损音乐工坊 (Vinyl &amp; Audiophile Studio)</h2>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Hi-Res FLAC / WAV / DSD 母带归档 · 实时 Web Audio 频谱仪 · 共 {total.toLocaleString()} 张专辑
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
            <input
              value={q}
              onChange={(e) => { setQ(e.target.value); setPage(1); }}
              placeholder="搜索专辑、歌手、曲目..."
              className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-white w-52 focus:outline-none focus:border-amber-400 select-text"
            />
          </div>
          <select
            value={fmtFilter}
            onChange={(e) => { setFmtFilter(e.target.value); setPage(1); }}
            className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-200"
          >
            <option value="">全部格式</option>
            {(facets.musicFormats || []).map((f: any) => (
              <option key={f.value} value={f.value}>{f.value} ({f.count})</option>
            ))}
          </select>
          <button
            onClick={() => { setFavoriteOnly(!favoriteOnly); setPage(1); }}
            className={`px-2.5 py-1.5 rounded-xl font-semibold border ${
              favoriteOnly ? 'bg-rose-500 text-white border-transparent' : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            ♥ 仅收藏
          </button>
        </div>
      </div>

      {!selectedAlbum || !activeTrack ? (
        <div className="py-16 text-center text-sm text-slate-500">当前筛选条件下暂无音乐专辑。</div>
      ) : (
        <>
          {/* Turntable & Tracklist */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-slate-900/60 border border-slate-800/80 rounded-2xl p-6 shadow-2xl flex flex-col justify-between">
              <div className="flex flex-col sm:flex-row items-center gap-6">
                {/* Spinning Vinyl */}
                <div className="relative">
                  <div className="w-44 h-44 sm:w-52 sm:h-52 rounded-full bg-neutral-950 p-2 shadow-2xl ring-4 ring-neutral-800/80 flex items-center justify-center relative overflow-hidden">
                    <div className="absolute inset-3 rounded-full border border-neutral-800/60 opacity-60" />
                    <div className="absolute inset-7 rounded-full border border-neutral-800/40 opacity-40" />
                    <div className="absolute inset-11 rounded-full border border-neutral-800/30 opacity-40" />
                    <div
                      className={`w-20 h-20 sm:w-24 sm:h-24 rounded-full overflow-hidden border-2 border-amber-500/40 relative z-10 ${isPlaying ? 'animate-spin' : ''}`}
                      style={{ animationDuration: '4s' }}
                    >
                      {selectedAlbum.cover ? (
                        <img src={apiUrl(selectedAlbum.cover)} alt={selectedAlbum.title} className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full bg-gradient-to-br from-amber-700 to-slate-900" />
                      )}
                      <div className="absolute inset-0 m-auto w-3.5 h-3.5 rounded-full bg-neutral-900 border border-neutral-600" />
                    </div>
                  </div>
                  <div className={`absolute top-2 right-2 w-12 h-1 bg-amber-400/80 rounded-full origin-right transition-transform duration-500 ${isPlaying ? 'rotate-12' : '-rotate-12 opacity-50'}`} />
                </div>

                {/* Now Playing + Live Spectrum */}
                <div className="flex-1 text-center sm:text-left space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-1.5">
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">{activeTrack.sampleRate}</span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-sky-500/20 text-sky-300 border border-sky-500/30">{activeTrack.bitDepth}</span>
                    <button
                      onClick={() => toggleFavorite(selectedAlbum)}
                      className={`px-2 py-0.5 rounded text-[10px] font-bold flex items-center gap-1 ${
                        selectedAlbum.favorite ? 'bg-rose-500 text-white' : 'bg-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      <Heart className={`w-3 h-3 ${selectedAlbum.favorite ? 'fill-current' : ''}`} /> 收藏专辑
                    </button>
                  </div>

                  <h3 className="text-lg font-extrabold text-white leading-tight truncate">{activeTrack.title}</h3>
                  <p className="text-sm text-slate-300 font-medium truncate">{activeTrack.artist}</p>
                  <p className="text-xs text-slate-400 truncate">
                    专辑: <span className="text-slate-200">{selectedAlbum.title}</span>{selectedAlbum.year ? ` (${selectedAlbum.year})` : ''}
                  </p>

                  {/* Real-time Web Audio Spectrum Visualizer */}
                  <div className="flex items-end gap-1 h-8 pt-2 justify-center sm:justify-start">
                    {bars.map((h, i) => (
                      <div
                        key={i}
                        className={`w-1.5 bg-gradient-to-t from-amber-500 to-sky-400 rounded-full transition-all duration-75 ${isPlaying ? 'opacity-100' : 'opacity-25'}`}
                        style={{ height: `${h}%` }}
                      />
                    ))}
                  </div>
                </div>
              </div>

              {/* Transport */}
              <div className="mt-6 pt-5 border-t border-slate-800/80 space-y-3">
                <div className="space-y-1">
                  <div onClick={seek} className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden cursor-pointer">
                    <div className="bg-gradient-to-r from-amber-400 to-sky-400 h-full rounded-full" style={{ width: `${progressPct}%` }} />
                  </div>
                  <div className="flex justify-between text-[10px] font-mono text-slate-400">
                    <span>{src ? fmt(position) : '--:--'}</span>
                    <span>{length ? fmt(length) : activeTrack.duration}</span>
                  </div>
                  {!src && activeTrack.resourceId && (
                    <div className="flex items-center justify-between text-[11px] text-amber-300">
                      <span>{activeTrack.format} 需调用外置 Hi-Fi 播放器直解</span>
                      <button onClick={() => openExternal(activeTrack.resourceId)} className="flex items-center gap-1 underline">
                        <ExternalLink className="w-3 h-3" /> 用系统播放器打开
                      </button>
                    </div>
                  )}
                  {playError && <p className="text-[10px] text-rose-400">{playError}</p>}
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setShuffle(!shuffle)}
                      title="随机播放"
                      className={`p-2 rounded-xl transition-colors ${shuffle ? 'bg-amber-500/20 text-amber-300' : 'bg-slate-800/60 text-slate-400 hover:text-white'}`}
                    >
                      <Shuffle className="w-3.5 h-3.5" />
                    </button>
                    <button onClick={handlePrev} className="p-2 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300">
                      <SkipBack className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => setIsPlaying(!isPlaying)}
                      className="p-3 rounded-2xl bg-gradient-to-tr from-amber-500 to-amber-400 text-black font-bold shadow-lg hover:scale-105 transition-all"
                    >
                      {isPlaying ? <Pause className="w-5 h-5 fill-black" /> : <Play className="w-5 h-5 fill-black translate-x-0.5" />}
                    </button>
                    <button onClick={handleNext} className="p-2 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300">
                      <SkipForward className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => setRepeatMode((m) => (m === 'off' ? 'all' : m === 'all' ? 'one' : 'off'))}
                      title={`循环模式: ${repeatMode}`}
                      className={`px-2 py-1.5 rounded-xl text-[10px] font-mono flex items-center gap-1 ${
                        repeatMode !== 'off' ? 'bg-amber-500/20 text-amber-300' : 'bg-slate-800/60 text-slate-400'
                      }`}
                    >
                      <Repeat className="w-3.5 h-3.5" />
                      {repeatMode === 'one' ? '1' : ''}
                    </button>
                  </div>

                  <div className="flex items-center gap-2 w-32">
                    <Volume2 className="w-4 h-4 text-slate-400 shrink-0" />
                    <input
                      type="range"
                      min="0"
                      max="100"
                      value={volume}
                      onChange={(e) => setVolume(Number(e.target.value))}
                      className="w-full h-1 bg-slate-800 rounded-lg appearance-none cursor-pointer accent-amber-400"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Tracklist */}
            <div className="lg:col-span-5 bg-slate-900/60 border border-slate-800/80 rounded-2xl p-5 shadow-2xl flex flex-col">
              <div className="flex items-center justify-between mb-3 pb-2 border-b border-slate-800">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <ListMusic className="w-4 h-4 text-amber-400" />
                  曲目列表 ({selectedAlbum.tracks.length} 首)
                </div>
                <span className="text-[11px] text-slate-400 font-mono">{selectedAlbum.format}</span>
              </div>

              <div className="flex-1 space-y-1.5 overflow-y-auto max-h-[340px] pr-1">
                {selectedAlbum.tracks.map((track, idx) => {
                  const isCurrent = idx === currentTrackIndex;
                  return (
                    <div
                      key={`${track.trackNo}-${idx}`}
                      onClick={() => { setCurrentTrackIndex(idx); setIsPlaying(true); }}
                      className={`p-2.5 rounded-xl border flex items-center justify-between cursor-pointer transition-all ${
                        isCurrent
                          ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                          : 'bg-slate-950/40 border-slate-800/60 text-slate-300 hover:bg-slate-800/50 hover:text-white'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-xs font-mono font-bold w-4 text-slate-500 shrink-0">
                          {isCurrent ? <Disc className="w-3.5 h-3.5 text-amber-400 animate-spin" /> : track.trackNo}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">{track.title}</div>
                          <div className="text-[10px] text-slate-400 truncate">{track.artist}</div>
                        </div>
                      </div>
                      <span className="text-[11px] font-mono text-slate-400 shrink-0 ml-2">{track.duration}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Paginated Album Shelf */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                <Disc className="w-4 h-4 text-amber-400" />
                专辑唱片架 ({total.toLocaleString()})
              </h4>
              {totalPages > 1 && (
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <span>第 {page}/{totalPages} 页</span>
                  <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} className="p-1 rounded bg-slate-800 disabled:opacity-40"><ChevronLeft className="w-3.5 h-3.5" /></button>
                  <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages} className="p-1 rounded bg-slate-800 disabled:opacity-40"><ChevronRight className="w-3.5 h-3.5" /></button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {albums.map((album) => {
                const isSelected = album.id === selectedAlbum.id;
                return (
                  <div
                    key={album.id}
                    onClick={() => { setSelectedId(album.id); setCurrentTrackIndex(0); setIsPlaying(true); }}
                    className={`p-3 rounded-2xl border transition-all cursor-pointer flex items-center gap-3 ${
                      isSelected
                        ? 'bg-slate-900 border-amber-500/50 shadow-lg shadow-amber-500/10'
                        : 'bg-slate-900/40 border-slate-800/80 hover:bg-slate-900/80 hover:border-slate-700'
                    }`}
                  >
                    {album.cover ? (
                      <img src={apiUrl(album.cover)} alt={album.title} loading="lazy" className="w-14 h-14 rounded-xl object-cover border border-slate-700 shrink-0" />
                    ) : (
                      <div className="w-14 h-14 rounded-xl bg-gradient-to-br from-amber-700 to-slate-900 border border-slate-700 flex items-center justify-center shrink-0">
                        <Disc className="w-5 h-5 text-amber-300/70" />
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <h5 className="text-xs font-bold text-white truncate flex items-center gap-1">
                        {album.favorite && <Heart className="w-3 h-3 text-rose-400 fill-rose-400 shrink-0" />}
                        {album.title}
                      </h5>
                      <p className="text-[11px] text-slate-400 truncate">{album.artist}</p>
                      <div className="mt-1 flex items-center gap-1.5 text-[10px]">
                        <span className="font-mono px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20">
                          {album.year || '—'}
                        </span>
                        <span className="text-slate-500 truncate">{album.format}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
export default LocalMusicStudio;
