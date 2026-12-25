import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  Film,
  FolderOpen,
  Play,
  RotateCcw,
  Subtitles,
  Tv,
  Volume2,
} from 'lucide-react';
import { apiGet, apiUrl, buildQuery, isAbortError, openExternalMedia, revealInExplorer } from '../api';
import { useExternalPlayers } from '../hooks';
import {
  Badge,
  Button,
  CardGridSkeleton,
  EmptyState,
  Modal,
  Pagination,
  Panel,
  SearchInput,
  SegmentedControl,
  SelectField,
  StudioHeader,
  useToast,
} from './ui';
import { VideoPlayer } from './VideoPlayer';
import type { AnimeSeries, Episode } from '../types';

const PAGE_SIZE = 24;

const Poster: React.FC<{ src: string | null; className: string; alt?: string }> = ({
  src,
  className,
  alt = '',
}) =>
  src ? (
    <img src={apiUrl(src)} alt={alt} loading="lazy" className={className} />
  ) : (
    <div className={`${className} bg-elevated flex items-center justify-center`}>
      <Tv className="w-6 h-6 text-ink-muted" aria-hidden="true" />
    </div>
  );

interface Props {
  series?: AnimeSeries[];
}

export const AnimeSeriesRail: React.FC<Props> = () => {
  const { players, selectedPlayer, setSelectedPlayer, selectedPlayerName } = useExternalPlayers();
  const toast = useToast();

  const [items, setItems] = useState<AnimeSeries[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);

  const [q, setQ] = useState('');
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [selectedSeason, setSelectedSeason] = useState<string>('all');
  const [playingEp, setPlayingEp] = useState<Episode | null>(null);

  // Deliberately excludes `selectedId` so clicking a series card fires ZERO redundant GETs
  const loadSeries = useCallback(
    (signal?: AbortSignal) => {
      setLoading(true);
      apiGet<{ items?: AnimeSeries[]; total?: number; totalPages?: number }>(
        `/api/series${buildQuery({ q, page, pageSize: PAGE_SIZE })}`,
        signal
      )
        .then((res) => {
          if (signal?.aborted) return;
          const list = res.items || [];
          setItems(list);
          setTotal(res.total || 0);
          setTotalPages(res.totalPages || 1);
          setSelectedId((prev) => {
            if (prev && list.some((s) => s.id === prev)) return prev;
            setSelectedSeason('all');
            return list[0]?.id;
          });
        })
        .catch((err) => {
          if (!isAbortError(err)) {
            toast.error('剧集列表载入失败，请检查本地引擎状态');
          }
        })
        .finally(() => {
          if (!signal?.aborted) setLoading(false);
        });
    },
    [q, page, toast]
  );

  useEffect(() => {
    const controller = new AbortController();
    const t = window.setTimeout(() => loadSeries(controller.signal), 120);
    return () => {
      window.clearTimeout(t);
      controller.abort();
    };
  }, [loadSeries]);

  const selectedSeries = items.find((x) => x.id === selectedId) || items[0];

  const launchExternal = async (ep: Episode) => {
    if (!ep.resourceId) return;
    try {
      const res = await openExternalMedia({
        resourceId: ep.resourceId,
        player: selectedPlayer,
        startSeconds: ep.resumeTimeSeconds || 0,
      });
      toast.info(`已调用 ${res.player || selectedPlayerName} 播放分集`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '外置播放器启动失败');
    }
  };

  const revealEp = async (ep: Episode) => {
    if (!ep.resourceId) return;
    try {
      await revealInExplorer({ resourceId: ep.resourceId });
      toast.info('已在 Windows 资源管理器中定位分集文件');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '定位本地文件失败');
    }
  };

  const seasons = selectedSeries
    ? Array.from(new Set(selectedSeries.episodes.map((e) => e.season ?? 1))).sort((a, b) => a - b)
    : [];
  const multiSeason = seasons.length > 1;
  const visibleEpisodes = selectedSeries
    ? selectedSeries.episodes.filter(
        (e) => selectedSeason === 'all' || String(e.season ?? 1) === selectedSeason
      )
    : [];
  const epLabel = (ep: Episode) =>
    multiSeason ? `S${ep.season ?? 1}E${ep.episodeNumber}` : `#${ep.episodeNumber}`;

  return (
    <div className="space-y-4">
      <StudioHeader
        icon={Tv}
        title="剧集与动漫追番档案"
        subtitleEn="Anime & TV Series Rail"
        description={
          <>
            多季智能分集归档 · 断点追番进度记录 · 外置播放器一键直解 · 共{' '}
            <span className="font-mono tabular-nums text-ink-secondary">{total.toLocaleString()}</span> 部剧集
          </>
        }
        actions={
          <>
            <SearchInput
              value={q}
              onChange={(val) => {
                setQ(val);
                setPage(1);
              }}
              placeholder="搜索剧集、动漫、制作公司..."
              className="w-56"
            />
            {players.length > 0 && (
              <SelectField
                aria-label="外置播放器选择"
                value={selectedPlayer}
                onChange={setSelectedPlayer}
                options={players.map((pl) => ({ value: pl.id, label: pl.name }))}
              />
            )}
          </>
        }
      />

      {loading && items.length === 0 ? (
        <CardGridSkeleton count={8} aspect="card" />
      ) : !selectedSeries ? (
        <EmptyState
          icon={<Tv className="w-5 h-5" />}
          title="当前筛选条件下暂无剧集"
          description="尝试清除搜索词，或在硬盘仓中挂载您的剧集/番剧目录。"
          action={
            q ? (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                onClick={() => {
                  setQ('');
                  setPage(1);
                }}
              >
                清除检索条件
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {/* Hero Summary Panel */}
          <Panel
            variant="surface"
            padding="lg"
            className="flex flex-col md:flex-row items-center gap-6"
          >
            <Poster
              src={selectedSeries.poster}
              alt={selectedSeries.title}
              className="w-32 h-48 rounded-xl object-cover border border-border-default shrink-0"
            />
            <div className="flex-1 space-y-2.5 text-center md:text-left min-w-0">
              <div className="flex flex-wrap items-center justify-center md:justify-start gap-1.5">
                <Badge tone="accent" size="xs">
                  {selectedSeries.status}
                </Badge>
                <Badge tone="neutral" mono size="xs">
                  {selectedSeries.seasonsCount} 季 · {selectedSeries.episodesCount} 话
                </Badge>
                {selectedSeries.genre && (
                  <Badge tone="neutral" size="xs">
                    {selectedSeries.genre}
                  </Badge>
                )}
              </div>
              <h2 className="text-xl font-semibold text-ink-primary tracking-tight select-text">
                {selectedSeries.title}
              </h2>
              <p className="text-xs text-ink-secondary select-text">
                原名: <span className="italic text-ink-primary">{selectedSeries.originalTitle}</span> ·
                制作: {selectedSeries.creator}
              </p>
              {selectedSeries.plot && (
                <p className="text-xs text-ink-muted max-w-2xl leading-relaxed line-clamp-3 select-text">
                  {selectedSeries.plot}
                </p>
              )}
            </div>
          </Panel>

          {/* Series Selector Grid */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-ink-primary flex items-center gap-2">
                <Film className="w-4 h-4 text-accent" aria-hidden="true" />
                <span>剧集列表</span>
                <span className="text-xs font-mono tabular-nums text-ink-muted">
                  ({total.toLocaleString()})
                </span>
              </h3>
              <Pagination
                compact
                page={page}
                totalPages={totalPages}
                total={total}
                unitLabel="部"
                onPageChange={setPage}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {items.map((item) => {
                const isSelected = item.id === selectedSeries.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setSelectedId(item.id);
                      setSelectedSeason('all');
                    }}
                    className={`w-full text-left p-3 rounded-xl border transition-colors duration-150 ease-studio flex items-center gap-3 ${
                      isSelected
                        ? 'bg-accent-tint border-accent-border'
                        : 'bg-surface border-border-subtle hover:bg-elevated/70 hover:border-border-default'
                    }`}
                  >
                    <Poster
                      src={item.poster}
                      alt={item.title}
                      className="w-12 h-16 rounded-lg object-cover border border-border-subtle shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-semibold text-ink-primary truncate">
                        {item.title}
                      </div>
                      <p className="text-[11px] text-ink-muted truncate mt-0.5">{item.creator}</p>
                      <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-ink-muted tabular-nums">
                        <span className="font-mono text-accent font-semibold">
                          {item.episodesCount} 话
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{item.seasonsCount} 季</span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Season Switcher + Episodes List */}
          <Panel
            variant="surface"
            padding="md"
            icon={<Tv className="w-4 h-4 text-accent" />}
            title={`分集列表 (${visibleEpisodes.length} 集)`}
            headerRight={
              multiSeason ? (
                <SegmentedControl
                  ariaLabel="选择季数"
                  size="xs"
                  value={selectedSeason}
                  onChange={setSelectedSeason}
                  options={[
                    { value: 'all', label: '全部季' },
                    ...seasons.map((s) => ({ value: String(s), label: `第 ${s} 季` })),
                  ]}
                />
              ) : undefined
            }
          >
            <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-1">
              {visibleEpisodes.map((ep) => (
                <div
                  key={ep.resourceId || `${ep.season ?? 1}-${ep.episodeNumber}`}
                  className="p-3 rounded-xl bg-inset border border-border-subtle hover:border-border-default transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-12 h-10 rounded-lg bg-accent-tint border border-accent-border flex items-center justify-center font-mono font-semibold text-accent text-xs tabular-nums shrink-0">
                      {epLabel(ep)}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-ink-primary truncate flex items-center gap-2">
                        <span className="truncate">{ep.title}</span>
                        {ep.resumeTimeSeconds && ep.resumeTimeSeconds > 5 ? (
                          <Badge
                            tone="bio"
                            mono
                            size="xs"
                            icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}
                          >
                            续播 {Math.floor(ep.resumeTimeSeconds / 60)}m
                          </Badge>
                        ) : null}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-ink-muted tabular-nums">
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                          {ep.duration}
                        </span>
                        <span className="flex items-center gap-1 text-ink-secondary">
                          <Volume2 className="w-3 h-3 text-accent shrink-0" aria-hidden="true" />
                          {ep.audio}
                        </span>
                        <span className="flex items-center gap-1 text-warning">
                          <Subtitles className="w-3 h-3 shrink-0" aria-hidden="true" />
                          {ep.sub}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {ep.resourceId && (
                      <>
                        <Button
                          variant="outline"
                          size="xs"
                          iconOnly
                          aria-label="在资源管理器中定位文件"
                          title="定位文件"
                          onClick={() => revealEp(ep)}
                          leftIcon={<FolderOpen className="w-3.5 h-3.5" />}
                        />
                        <Button
                          variant="secondary"
                          size="xs"
                          leftIcon={<ExternalLink className="w-3.5 h-3.5 text-accent" />}
                          onClick={() => launchExternal(ep)}
                        >
                          外置播放
                        </Button>
                      </>
                    )}
                    <Button
                      variant="primary"
                      size="xs"
                      leftIcon={<Play className="w-3.5 h-3.5 fill-current" />}
                      onClick={() => setPlayingEp(ep)}
                    >
                      播放
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </Panel>
        </>
      )}

      {/* Episode Player Modal */}
      <Modal
        open={Boolean(playingEp && selectedSeries)}
        onClose={() => setPlayingEp(null)}
        size="xl"
        icon={<Tv className="w-4 h-4" />}
        title={playingEp ? `正在播放: ${epLabel(playingEp)} ${playingEp.title}` : undefined}
        subtitle={selectedSeries?.title}
        headerActions={
          playingEp?.resourceId ? (
            <Button
              variant="primary"
              size="xs"
              leftIcon={<ExternalLink className="w-3.5 h-3.5" />}
              onClick={() => launchExternal(playingEp)}
            >
              用 {selectedPlayerName} 打开
            </Button>
          ) : undefined
        }
      >
        {playingEp && selectedSeries && (
          <div className="aspect-video bg-black rounded-xl flex items-center justify-center border border-border-subtle relative overflow-hidden">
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
                  type="button"
                  aria-label="使用外置播放器播放此分集"
                  onClick={() => launchExternal(playingEp)}
                  className="w-14 h-14 rounded-full bg-accent hover:bg-accent-hover text-accent-ink flex items-center justify-center mx-auto transition-colors"
                >
                  <Play className="w-7 h-7 fill-current ml-0.5" />
                </button>
                <p className="text-xs text-ink-secondary font-mono max-w-md">
                  {playingEp.mediaUrl
                    ? `${playingEp.filename || '当前分集'} 为 MKV / 非原生封装，点击上方按钮使用 ${selectedPlayerName} 原画直解。`
                    : '示例剧集 — 在硬盘仓添加本地剧集目录即可播放。'}
                </p>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};

export default AnimeSeriesRail;
