import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Disc,
  ExternalLink,
  Heart,
  ListMusic,
  Music,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
} from 'lucide-react';
import { apiGet, apiSend, apiUrl, buildQuery, formatDuration, isAbortError, openExternalMedia } from '../api';
import { useFacets } from '../hooks';
import {
  Badge,
  Button,
  CardGridSkeleton,
  EmptyState,
  FilterPill,
  Pagination,
  Panel,
  SearchInput,
  SelectField,
  StudioHeader,
  Toolbar,
  useToast,
} from './ui';
import { AudioSpectrumCanvas } from './music/AudioSpectrumCanvas';
import type { Album, AudioProgress, MusicController, NowPlayingState } from '../types';

export type { MusicController, NowPlayingState };

interface Props {
  albums?: Album[];
  onNowPlayingChange?: (state: NowPlayingState | null) => void;
  controllerRef?: React.MutableRefObject<MusicController | null>;
}

const PAGE_SIZE = 24;

export const LocalMusicStudio: React.FC<Props> = ({ onNowPlayingChange, controllerRef }) => {
  const { facets } = useFacets();
  const toast = useToast();

  const [albums, setAlbums] = useState<Album[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);

  const [q, setQ] = useState('');
  const [fmtFilter, setFmtFilter] = useState('');
  const [favoriteOnly, setFavoriteOnly] = useState(false);

  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [currentTrackIndex, setCurrentTrackIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [hasActivatedSession, setHasActivatedSession] = useState<boolean>(false);
  const [shuffle, setShuffle] = useState<boolean>(false);
  const [repeatMode, setRepeatMode] = useState<'off' | 'all' | 'one'>('all');
  const [volume, setVolume] = useState<number>(85);
  const [position, setPosition] = useState(0);
  const [length, setLength] = useState(0);
  const [playError, setPlayError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceAttachedRef = useRef<boolean>(false);

  // Refs to avoid stale closures and decouple progress ticks from App.tsx
  const isPlayingRef = useRef<boolean>(false);
  isPlayingRef.current = isPlaying;

  const progressRef = useRef<AudioProgress>({ position: 0, length: 0 });
  const progressListenersRef = useRef<Set<(p: AudioProgress) => void>>(new Set());

  const broadcastProgress = useCallback((next: AudioProgress) => {
    progressRef.current = next;
    progressListenersRef.current.forEach((listener) => listener(next));
  }, []);

  // Load paginated albums — deliberately excludes `selectedId` so clicking an album fires 0 GETs
  const loadAlbums = useCallback(
    (signal?: AbortSignal) => {
      setLoading(true);
      const qs = buildQuery({
        q,
        format: fmtFilter,
        favorite: favoriteOnly || undefined,
        page,
        pageSize: PAGE_SIZE,
      });
      apiGet<{ items?: Album[]; total?: number; totalPages?: number }>(`/api/albums${qs}`, signal)
        .then((res) => {
          if (signal?.aborted) return;
          const list = res.items || [];
          setAlbums(list);
          setTotal(res.total || 0);
          setTotalPages(res.totalPages || 1);
          setSelectedId((prev) => {
            if (prev && list.some((a) => a.id === prev)) return prev;
            if (list.length > 0) {
              setCurrentTrackIndex(0);
              return list[0].id;
            }
            return undefined;
          });
        })
        .catch((err) => {
          if (!isAbortError(err)) {
            toast.error('专辑列表载入失败，请检查本地引擎连接');
          }
        })
        .finally(() => {
          if (!signal?.aborted) setLoading(false);
        });
    },
    [q, fmtFilter, favoriteOnly, page, toast]
  );

  useEffect(() => {
    const controller = new AbortController();
    const t = window.setTimeout(() => loadAlbums(controller.signal), 120);
    return () => {
      window.clearTimeout(t);
      controller.abort();
    };
  }, [loadAlbums]);

  const selectedAlbum = albums.find((a) => a.id === selectedId) || albums[0];
  const activeTrack = selectedAlbum?.tracks[currentTrackIndex] || selectedAlbum?.tracks[0];
  const src = activeTrack?.playable && activeTrack.mediaUrl ? apiUrl(activeTrack.mediaUrl) : '';
  const activeDurationSec = activeTrack?.durationSeconds || 0;

  const ensureAnalyser = useCallback(() => {
    const el = audioRef.current;
    if (!el || sourceAttachedRef.current) return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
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
      /* Fallback synthetic visualizer when AudioContext is restricted */
    }
  }, []);

  // Cleanly release AudioContext on unmount
  useEffect(() => {
    return () => {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      analyserRef.current = null;
      if (ctx && ctx.state !== 'closed') {
        ctx.close().catch(() => {});
      }
    };
  }, []);

  // Load new track src without stale closures
  useEffect(() => {
    const el = audioRef.current;
    setPosition(0);
    setLength(activeDurationSec);
    broadcastProgress({ position: 0, length: activeDurationSec });
    setPlayError(null);
    if (!el) return;
    if (!src) {
      el.removeAttribute('src');
      el.load();
      return;
    }
    el.src = src;
    if (isPlayingRef.current) {
      ensureAnalyser();
      audioCtxRef.current?.resume().catch(() => {});
      el.play().catch((e: unknown) => setPlayError(e instanceof Error ? e.message : String(e)));
    }
  }, [src, activeDurationSec, ensureAnalyser, broadcastProgress]);

  // React to play/pause toggles
  useEffect(() => {
    const el = audioRef.current;
    if (!el || !src) return;
    if (isPlaying) {
      setHasActivatedSession(true);
      ensureAnalyser();
      audioCtxRef.current?.resume().catch(() => {});
      el.play().catch((e: unknown) => setPlayError(e instanceof Error ? e.message : String(e)));
    } else {
      el.pause();
    }
  }, [isPlaying, src, ensureAnalyser]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume / 100;
  }, [volume]);

  const toggleFavorite = async (album: Album) => {
    try {
      const updated = await apiSend<{ favorite?: boolean }>('POST', '/api/curation', {
        assetId: album.id,
        favorite: !album.favorite,
      });
      setAlbums((prev) =>
        prev.map((a) => (a.id === album.id ? { ...a, favorite: updated.favorite } : a))
      );
      toast.success(updated.favorite ? `已收藏专辑「${album.title}」` : `已取消收藏「${album.title}」`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '更新收藏状态失败');
    }
  };

  const handleNext = useCallback(() => {
    if (!selectedAlbum || selectedAlbum.tracks.length === 0) return;
    const n = selectedAlbum.tracks.length;
    if (shuffle && n > 1) {
      setCurrentTrackIndex((prev) => {
        const next = Math.floor(Math.random() * n);
        return next === prev ? (prev + 1) % n : next;
      });
    } else {
      setCurrentTrackIndex((prev) => (prev + 1) % n);
    }
  }, [selectedAlbum, shuffle]);

  const handlePrev = useCallback(() => {
    if (!selectedAlbum || selectedAlbum.tracks.length === 0) return;
    const n = selectedAlbum.tracks.length;
    setCurrentTrackIndex((prev) => (prev - 1 + n) % n);
  }, [selectedAlbum]);

  const transportRef = useRef({ next: handleNext, prev: handlePrev });
  transportRef.current = { next: handleNext, prev: handlePrev };

  // Wire stable MusicController (with direct progress pub-sub for MiniAudioPlayer)
  useEffect(() => {
    if (!controllerRef) return;
    controllerRef.current = {
      togglePlay: () => {
        setHasActivatedSession(true);
        setIsPlaying((p) => !p);
      },
      next: () => transportRef.current.next(),
      prev: () => transportRef.current.prev(),
      stop: () => {
        setIsPlaying(false);
        setHasActivatedSession(false);
        if (audioRef.current) {
          audioRef.current.pause();
          audioRef.current.currentTime = 0;
        }
        setPosition(0);
        broadcastProgress({ position: 0, length: 0 });
        onNowPlayingChange?.(null);
      },
      subscribeProgress: (listener) => {
        progressListenersRef.current.add(listener);
        listener(progressRef.current);
        return () => {
          progressListenersRef.current.delete(listener);
        };
      },
    };
    return () => {
      controllerRef.current = null;
    };
  }, [controllerRef, onNowPlayingChange, broadcastProgress]);

  // Emit NowPlaying metadata ONLY when track / album / play-state changes (NOT on timeupdate!)
  useEffect(() => {
    if (!onNowPlayingChange) return;
    if (!selectedAlbum || !activeTrack || !hasActivatedSession) return;
    onNowPlayingChange({
      trackTitle: activeTrack.title,
      artist: activeTrack.artist,
      albumTitle: selectedAlbum.title,
      cover: selectedAlbum.cover,
      format: `${activeTrack.sampleRate} · ${activeTrack.bitDepth}`,
      isPlaying,
      position: progressRef.current.position,
      length: progressRef.current.length,
    });
  }, [
    selectedAlbum?.id,
    selectedAlbum?.title,
    selectedAlbum?.cover,
    activeTrack?.title,
    activeTrack?.artist,
    activeTrack?.sampleRate,
    activeTrack?.bitDepth,
    isPlaying,
    hasActivatedSession,
    onNowPlayingChange,
  ]);

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = audioRef.current;
    if (!el || !src || !length) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nextPos = Math.max(0, Math.min(length, ((e.clientX - rect.left) / rect.width) * length));
    el.currentTime = nextPos;
    setPosition(nextPos);
    broadcastProgress({ position: nextPos, length });
  };

  const openExternal = async (resId?: string) => {
    if (!resId) return;
    try {
      const res = await openExternalMedia({ resourceId: resId, player: 'default' });
      toast.info(`已调用 ${res.player || '系统播放器'} 播放无损音轨`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '外置播放器启动失败');
    }
  };

  const hasFilters = Boolean(q || fmtFilter || favoriteOnly);
  const progressPct = length > 0 ? Math.min(100, (position / length) * 100) : 0;

  return (
    <div className="space-y-4">
      <audio
        ref={audioRef}
        crossOrigin="anonymous"
        preload="metadata"
        onTimeUpdate={(e) => {
          const cur = e.currentTarget.currentTime;
          const dur = Number.isFinite(e.currentTarget.duration)
            ? e.currentTarget.duration
            : progressRef.current.length;
          setPosition(cur);
          broadcastProgress({ position: cur, length: dur });
        }}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration)) {
            const dur = e.currentTarget.duration;
            setLength(dur);
            broadcastProgress({ position: e.currentTarget.currentTime, length: dur });
          }
        }}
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
        onError={() => src && setPlayError('此音频编码暂不支持内置解码，请使用系统 Hi-Fi 播放器直解。')}
      />

      <StudioHeader
        icon={Music}
        title="黑胶与本地无损音乐工坊"
        subtitleEn="Vinyl & Hi-Res Audio"
        description={
          <>
            Hi-Res FLAC / WAV / DSD 母带归档 · 实时 Web Audio 频谱仪 · 跨工坊持久迷你播控 · 共{' '}
            <span className="font-mono tabular-nums text-ink-secondary">{total.toLocaleString()}</span> 张专辑
          </>
        }
        actions={
          hasFilters ? (
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
              onClick={() => {
                setQ('');
                setFmtFilter('');
                setFavoriteOnly(false);
                setPage(1);
              }}
            >
              重置筛选
            </Button>
          ) : undefined
        }
      />

      <Toolbar
        primary={
          <>
            <SearchInput
              value={q}
              onChange={(val) => {
                setQ(val);
                setPage(1);
              }}
              placeholder="搜索专辑、歌手、曲目..."
              className="flex-1 min-w-[200px] max-w-sm"
            />
            <SelectField
              aria-label="按音频格式筛选"
              value={fmtFilter}
              onChange={(val) => {
                setFmtFilter(val);
                setPage(1);
              }}
              placeholder="全部音频格式"
              options={(facets.musicFormats || []).map((f) => ({
                value: f.value,
                label: `${f.value} (${f.count})`,
              }))}
            />
            <FilterPill
              active={favoriteOnly}
              tone="danger"
              icon={<Heart className={`w-3 h-3 ${favoriteOnly ? 'fill-current' : ''}`} />}
              onClick={() => {
                setFavoriteOnly((v) => !v);
                setPage(1);
              }}
            >
              仅收藏
            </FilterPill>
          </>
        }
      />

      {loading && albums.length === 0 ? (
        <CardGridSkeleton count={8} aspect="card" />
      ) : !selectedAlbum || !activeTrack ? (
        <EmptyState
          icon={<Disc className="w-5 h-5" />}
          title="当前筛选条件下暂无音乐专辑"
          description="尝试清除筛选关键词，或在硬盘仓中挂载本地 FLAC / WAV / DSD 音乐文件夹。"
          action={
            hasFilters ? (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                onClick={() => {
                  setQ('');
                  setFmtFilter('');
                  setFavoriteOnly(false);
                  setPage(1);
                }}
              >
                清除筛选条件
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {/* Turntable & Tracklist */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <Panel
              variant="surface"
              padding="lg"
              className="lg:col-span-7 flex flex-col justify-between"
            >
              <div className="flex flex-col sm:flex-row items-center gap-6">
                {/* Spinning Vinyl Platter */}
                <div className="relative shrink-0">
                  <div className="w-44 h-44 sm:w-48 sm:h-48 rounded-full bg-inset p-2 ring-2 ring-border-default flex items-center justify-center relative overflow-hidden">
                    <div className="absolute inset-3 rounded-full border border-border-subtle opacity-70" />
                    <div className="absolute inset-7 rounded-full border border-border-subtle opacity-50" />
                    <div className="absolute inset-11 rounded-full border border-border-subtle opacity-40" />
                    <div
                      className={`w-20 h-20 sm:w-24 sm:h-24 rounded-full overflow-hidden border-2 border-warning-border relative z-10 ${
                        isPlaying ? 'animate-spin' : ''
                      }`}
                      style={{ animationDuration: '5s' }}
                    >
                      {selectedAlbum.cover ? (
                        <img
                          src={apiUrl(selectedAlbum.cover)}
                          alt={selectedAlbum.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full bg-elevated flex items-center justify-center">
                          <Disc className="w-8 h-8 text-ink-muted" aria-hidden="true" />
                        </div>
                      )}
                      <div className="absolute inset-0 m-auto w-3.5 h-3.5 rounded-full bg-inset border border-border-strong" />
                    </div>
                  </div>
                  <div
                    className={`absolute top-2.5 right-2 w-12 h-1 bg-warning/80 rounded-full origin-right transition-transform duration-300 ease-studio ${
                      isPlaying ? 'rotate-12' : '-rotate-12 opacity-40'
                    }`}
                    aria-hidden="true"
                  />
                </div>

                {/* Now Playing Details + Zero-Rerender Canvas Spectrum */}
                <div className="flex-1 text-center sm:text-left space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-1.5">
                    <Badge tone="warning" mono size="xs">
                      {activeTrack.sampleRate}
                    </Badge>
                    <Badge tone="accent" mono size="xs">
                      {activeTrack.bitDepth}
                    </Badge>
                    <Button
                      variant={selectedAlbum.favorite ? 'danger' : 'outline'}
                      size="xs"
                      leftIcon={
                        <Heart className={`w-3 h-3 ${selectedAlbum.favorite ? 'fill-current' : ''}`} />
                      }
                      onClick={() => toggleFavorite(selectedAlbum)}
                    >
                      {selectedAlbum.favorite ? '已收藏专辑' : '收藏专辑'}
                    </Button>
                  </div>

                  <h2 className="text-lg font-semibold text-ink-primary leading-tight truncate select-text">
                    {activeTrack.title}
                  </h2>
                  <p className="text-sm text-ink-secondary font-medium truncate select-text">
                    {activeTrack.artist}
                  </p>
                  <p className="text-xs text-ink-muted truncate select-text">
                    专辑: <span className="text-ink-secondary">{selectedAlbum.title}</span>
                    {selectedAlbum.year ? ` (${selectedAlbum.year})` : ''}
                  </p>

                  <div className="pt-2 flex justify-center sm:justify-start">
                    <AudioSpectrumCanvas
                      analyserRef={analyserRef}
                      isPlaying={isPlaying}
                      hasSrc={Boolean(src)}
                    />
                  </div>
                </div>
              </div>

              {/* Transport Controls */}
              <div className="mt-5 pt-4 border-t border-border-subtle space-y-3">
                <div className="space-y-1.5">
                  <div
                    role="slider"
                    tabIndex={src && length > 0 ? 0 : -1}
                    aria-label="播放进度"
                    aria-valuemin={0}
                    aria-valuemax={Math.round(length)}
                    aria-valuenow={Math.round(position)}
                    onClick={seek}
                    onKeyDown={(e) => {
                      const el = audioRef.current;
                      if (!el || !src || !length) return;
                      if (e.key === 'ArrowRight') {
                        el.currentTime = Math.min(length, el.currentTime + 5);
                      } else if (e.key === 'ArrowLeft') {
                        el.currentTime = Math.max(0, el.currentTime - 5);
                      }
                    }}
                    className={`w-full bg-inset border border-border-subtle h-2 rounded-full overflow-hidden ${
                      src && length > 0 ? 'cursor-pointer' : 'opacity-60'
                    }`}
                  >
                    <div
                      className="bg-accent h-full rounded-full transition-[width] duration-150"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-[11px] font-mono tabular-nums text-ink-muted">
                    <span>{src ? formatDuration(position) : '--:--'}</span>
                    <span>{length ? formatDuration(length) : activeTrack.duration}</span>
                  </div>

                  {!src && activeTrack.resourceId && (
                    <div className="flex items-center justify-between gap-2 text-xs text-warning pt-0.5">
                      <span>{activeTrack.format} 需调用外置 Hi-Fi 播放器直解</span>
                      <Button
                        variant="outline"
                        size="xs"
                        leftIcon={<ExternalLink className="w-3 h-3" />}
                        onClick={() => openExternal(activeTrack.resourceId)}
                      >
                        用系统播放器打开
                      </Button>
                    </div>
                  )}
                  {playError && (
                    <p role="alert" className="text-xs text-danger">
                      {playError}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      iconOnly
                      active={shuffle}
                      aria-pressed={shuffle}
                      aria-label="随机播放"
                      title="随机播放"
                      onClick={() => setShuffle((v) => !v)}
                      leftIcon={<Shuffle className="w-3.5 h-3.5" />}
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      iconOnly
                      aria-label="上一首"
                      title="上一首"
                      onClick={handlePrev}
                      leftIcon={<SkipBack className="w-4 h-4" />}
                    />
                    <Button
                      variant="primary"
                      size="md"
                      iconOnly
                      aria-label={isPlaying ? '暂停播放' : '开始播放'}
                      title={isPlaying ? '暂停' : '播放'}
                      onClick={() => {
                        setHasActivatedSession(true);
                        setIsPlaying((p) => !p);
                      }}
                      leftIcon={
                        isPlaying ? (
                          <Pause className="w-4 h-4 fill-current" />
                        ) : (
                          <Play className="w-4 h-4 fill-current ml-0.5" />
                        )
                      }
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      iconOnly
                      aria-label="下一首"
                      title="下一首"
                      onClick={handleNext}
                      leftIcon={<SkipForward className="w-4 h-4" />}
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      active={repeatMode !== 'off'}
                      aria-label={`循环模式: ${repeatMode}`}
                      title={`循环模式: ${repeatMode === 'off' ? '关闭' : repeatMode === 'all' ? '列表循环' : '单曲循环'}`}
                      onClick={() =>
                        setRepeatMode((m) => (m === 'off' ? 'all' : m === 'all' ? 'one' : 'off'))
                      }
                      leftIcon={<Repeat className="w-3.5 h-3.5" />}
                    >
                      {repeatMode === 'one' ? '单曲' : repeatMode === 'all' ? '循环' : '关闭'}
                    </Button>
                  </div>

                  <div className="flex items-center gap-2 w-36">
                    <Volume2 className="w-4 h-4 text-ink-muted shrink-0" aria-hidden="true" />
                    <input
                      type="range"
                      min={0}
                      max={100}
                      aria-label="输出音量"
                      value={volume}
                      onChange={(e) => setVolume(Number(e.target.value))}
                      className="w-full h-1.5 bg-inset rounded-lg appearance-none cursor-pointer accent-accent"
                    />
                    <span className="text-[11px] font-mono tabular-nums text-ink-muted w-8 text-right shrink-0">
                      {volume}%
                    </span>
                  </div>
                </div>
              </div>
            </Panel>

            {/* Tracklist */}
            <Panel
              variant="surface"
              padding="md"
              className="lg:col-span-5 flex flex-col"
              icon={<ListMusic className="w-4 h-4 text-accent" />}
              title={`曲目列表 (${selectedAlbum.tracks.length} 首)`}
              headerRight={
                <Badge tone="neutral" mono size="xs">
                  {selectedAlbum.format}
                </Badge>
              }
            >
              <div className="flex-1 space-y-1.5 overflow-y-auto max-h-[340px] pr-1">
                {selectedAlbum.tracks.map((track, idx) => {
                  const isCurrent = idx === currentTrackIndex;
                  return (
                    <button
                      key={`${track.trackNo}-${idx}`}
                      type="button"
                      aria-current={isCurrent ? 'true' : undefined}
                      onClick={() => {
                        setCurrentTrackIndex(idx);
                        setHasActivatedSession(true);
                        setIsPlaying(true);
                      }}
                      className={`w-full text-left p-2.5 rounded-lg border flex items-center justify-between gap-2 transition-colors duration-150 ease-studio ${
                        isCurrent
                          ? 'bg-accent-tint border-accent-border text-ink-primary'
                          : 'bg-inset border-border-subtle text-ink-secondary hover:bg-elevated hover:text-ink-primary'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-xs font-mono tabular-nums font-semibold w-5 text-ink-muted shrink-0 flex items-center justify-center">
                          {isCurrent ? (
                            <Disc
                              className={`w-3.5 h-3.5 text-accent ${isPlaying ? 'animate-spin' : ''}`}
                              aria-hidden="true"
                            />
                          ) : (
                            track.trackNo
                          )}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">{track.title}</div>
                          <div className="text-[11px] text-ink-muted truncate">{track.artist}</div>
                        </div>
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-ink-muted shrink-0">
                        {track.duration}
                      </span>
                    </button>
                  );
                })}
              </div>
            </Panel>
          </div>

          {/* Paginated Album Shelf */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-ink-primary flex items-center gap-2">
                <Disc className="w-4 h-4 text-accent" aria-hidden="true" />
                <span>专辑唱片架</span>
                <span className="text-xs font-mono tabular-nums text-ink-muted">
                  ({total.toLocaleString()})
                </span>
              </h2>
              <Pagination
                compact
                page={page}
                totalPages={totalPages}
                total={total}
                unitLabel="张"
                onPageChange={setPage}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {albums.map((album) => {
                const isSelected = album.id === selectedAlbum.id;
                return (
                  <button
                    key={album.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setSelectedId(album.id);
                      setCurrentTrackIndex(0);
                      setHasActivatedSession(true);
                      setIsPlaying(true);
                    }}
                    className={`w-full text-left p-3 rounded-xl border transition-colors duration-150 ease-studio flex items-center gap-3 ${
                      isSelected
                        ? 'bg-elevated border-accent-border'
                        : 'bg-surface border-border-subtle hover:bg-elevated/70 hover:border-border-default'
                    }`}
                  >
                    {album.cover ? (
                      <img
                        src={apiUrl(album.cover)}
                        alt={album.title}
                        loading="lazy"
                        className="w-14 h-14 rounded-lg object-cover border border-border-subtle shrink-0 bg-inset"
                      />
                    ) : (
                      <div className="w-14 h-14 rounded-lg bg-inset border border-border-subtle flex items-center justify-center shrink-0">
                        <Disc className="w-5 h-5 text-ink-muted" aria-hidden="true" />
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="text-[13px] font-semibold text-ink-primary truncate flex items-center gap-1.5">
                        {album.favorite && (
                          <Heart className="w-3 h-3 text-danger fill-current shrink-0" aria-hidden="true" />
                        )}
                        <span className="truncate">{album.title}</span>
                      </div>
                      <p className="text-[11px] text-ink-muted truncate mt-0.5">{album.artist}</p>
                      <div className="mt-1.5 flex items-center gap-1.5 text-[11px]">
                        <Badge tone="neutral" mono size="xs">
                          {album.year || '—'}
                        </Badge>
                        <span className="text-ink-muted truncate font-mono">{album.format}</span>
                      </div>
                    </div>
                  </button>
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
