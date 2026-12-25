import React, { useCallback, useEffect, useState } from 'react';
import {
  Eye,
  FileText,
  Film,
  Heart,
  Layers,
  Play,
  RotateCcw,
  Star,
  Volume2,
} from 'lucide-react';
import { apiGet, apiSend, apiUrl, buildQuery, formatBytes, isAbortError } from '../api';
import { useExternalPlayers, useFacets } from '../hooks';
import {
  Badge,
  Button,
  CardGridSkeleton,
  EmptyState,
  FilterPill,
  Pagination,
  SearchInput,
  SegmentedControl,
  SelectField,
  StudioHeader,
  Toolbar,
  useToast,
} from './ui';
import { FilmDetailModal } from './cinema/FilmDetailModal';
import type { FilmItem, PendingTranscodeItem, Scene } from '../types';

const yearSuffix = (y: number | null) => (y ? ` (${y})` : '');
const PAGE_SIZE = 48;

interface Props {
  films?: FilmItem[];
  onSendToTranscoder?: (item: PendingTranscodeItem) => void;
  onLibraryChanged?: () => void;
}

export const TactileCinemaRail: React.FC<Props> = ({ onSendToTranscoder, onLibraryChanged }) => {
  const { facets } = useFacets();
  const { players, selectedPlayer, setSelectedPlayer, selectedPlayerName } = useExternalPlayers();
  const toast = useToast();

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

  // Detail modal state
  const [selectedFilm, setSelectedFilm] = useState<FilmItem | null>(null);

  const loadFilms = useCallback(
    (signal?: AbortSignal) => {
      setLoading(true);
      const qs = buildQuery({
        q,
        clipFilter,
        rootId,
        container,
        quality,
        playable: playableOnly || undefined,
        hasNfo: hasNfo || undefined,
        favorite: favoriteOnly || undefined,
        sort,
        page,
        pageSize: PAGE_SIZE,
      });
      apiGet<{ items?: FilmItem[]; total?: number; totalPages?: number }>(`/api/films${qs}`, signal)
        .then((res) => {
          if (signal?.aborted) return;
          setItems(res.items || []);
          setTotal(res.total || 0);
          setTotalPages(res.totalPages || 1);
        })
        .catch((err) => {
          if (!isAbortError(err)) {
            toast.error('影片库载入失败，请确认本地后端运行正常');
          }
        })
        .finally(() => {
          if (!signal?.aborted) setLoading(false);
        });
    },
    [q, clipFilter, rootId, container, quality, playableOnly, hasNfo, favoriteOnly, sort, page, toast]
  );

  useEffect(() => {
    const controller = new AbortController();
    const t = window.setTimeout(() => loadFilms(controller.signal), 120);
    return () => {
      window.clearTimeout(t);
      controller.abort();
    };
  }, [loadFilms]);

  const updateCuration = useCallback(
    async (film: FilmItem, patch: Record<string, unknown>) => {
      try {
        const updated = await apiSend<{ rating?: number; favorite?: boolean; watched?: boolean }>(
          'POST',
          '/api/curation',
          { assetId: film.assetId, ...patch }
        );
        const apply = (it: FilmItem) =>
          it.assetId === film.assetId
            ? {
                ...it,
                userRating: updated.rating,
                favorite: updated.favorite,
                watched: updated.watched,
              }
            : it;
        setItems((prev) => prev.map(apply));
        setSelectedFilm((prev) => (prev ? apply(prev) : prev));
        onLibraryChanged?.();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '保存个人标记失败');
      }
    },
    [onLibraryChanged, toast]
  );

  const handleScenesUpdated = useCallback((assetId: string, scenes: Scene[]) => {
    setItems((prev) => prev.map((it) => (it.assetId === assetId ? { ...it, scenes } : it)));
    setSelectedFilm((cur) => (cur && cur.assetId === assetId ? { ...cur, scenes } : cur));
  }, []);

  const handleSwitchEdition = useCallback(
    (assetId: string) => {
      const found = items.find((x) => x.assetId === assetId);
      if (found) setSelectedFilm(found);
    },
    [items]
  );

  const resetFilters = () => {
    setQ('');
    setClipFilter('all');
    setRootId('');
    setContainer('');
    setQuality('');
    setPlayableOnly(false);
    setHasNfo(false);
    setFavoriteOnly(false);
    setPage(1);
  };

  const hasFilters = Boolean(
    q || clipFilter !== 'all' || rootId || container || quality || playableOnly || hasNfo || favoriteOnly
  );

  const totalClipsAndMovies = (facets.movieCount || 0) + (facets.clipCount || 0) || total;

  return (
    <div className="space-y-4">
      <StudioHeader
        icon={Film}
        title="电影原盘与本地影像库"
        subtitleEn="Tactile Cinema Rail"
        description={
          <>
            全库分页检索 · 电影/相机素材区分 · 多版本切换 · FFprobe 实时流分析 · 共{' '}
            <span className="font-mono tabular-nums text-ink-secondary">{total.toLocaleString()}</span> 部
          </>
        }
        actions={
          <>
            <SelectField
              aria-label="影片排序方式"
              value={sort}
              onChange={(val) => {
                setSort(val);
                setPage(1);
              }}
              options={[
                { value: 'date_desc', label: '按最近修改时间' },
                { value: 'year_desc', label: '按上映年份' },
                { value: 'title_asc', label: '按片名 A-Z' },
                { value: 'size_desc', label: '按文件体积 (最大优先)' },
                { value: 'rating_desc', label: '按个人评分优先' },
              ]}
            />
            {hasFilters && (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                onClick={resetFilters}
              >
                重置
              </Button>
            )}
          </>
        }
      />

      {/* Unified Filter Toolbar */}
      <Toolbar
        primary={
          <>
            <SearchInput
              value={q}
              onChange={(val) => {
                setQ(val);
                setPage(1);
              }}
              placeholder="搜索片名、导演、演员、剧情、文件名..."
              className="flex-1 min-w-[200px]"
            />

            <SegmentedControl
              ariaLabel="影片类型筛选"
              size="xs"
              value={clipFilter}
              onChange={(val) => {
                setClipFilter(val);
                setPage(1);
              }}
              options={[
                { value: 'all', label: '全部', count: totalClipsAndMovies },
                {
                  value: 'movies',
                  label: '电影影片',
                  count: facets.movieCount || (clipFilter === 'all' ? total : 0),
                },
                { value: 'clips', label: '相机素材', count: facets.clipCount ?? 0 },
              ]}
            />

            {(facets.roots || []).length > 1 && (
              <SelectField
                aria-label="按媒体根目录筛选"
                value={rootId}
                onChange={(val) => {
                  setRootId(val);
                  setPage(1);
                }}
                placeholder="全部媒体根目录"
                className="max-w-[170px]"
                options={(facets.roots || []).map((r) => ({ value: r.id, label: r.path }))}
              />
            )}

            <SelectField
              aria-label="按封装格式筛选"
              value={container}
              onChange={(val) => {
                setContainer(val);
                setPage(1);
              }}
              placeholder="全部封装"
              options={(facets.filmContainers || []).map((c) => ({
                value: c.value,
                label: `${c.value} (${c.count})`,
              }))}
            />

            <SelectField
              aria-label="按画质规格筛选"
              value={quality}
              onChange={(val) => {
                setQuality(val);
                setPage(1);
              }}
              placeholder="全部画质"
              options={(facets.filmQualities || []).map((qItem) => ({
                value: qItem.value,
                label: `${qItem.value} (${qItem.count})`,
              }))}
            />
          </>
        }
        secondary={
          <>
            <div className="flex flex-wrap items-center gap-1.5">
              <FilterPill
                active={playableOnly}
                tone="bio"
                icon={<Play className="w-3 h-3" />}
                onClick={() => {
                  setPlayableOnly((v) => !v);
                  setPage(1);
                }}
              >
                浏览器直解 (MP4/WebM)
              </FilterPill>
              <FilterPill
                active={hasNfo}
                icon={<FileText className="w-3 h-3" />}
                onClick={() => {
                  setHasNfo((v) => !v);
                  setPage(1);
                }}
              >
                含 Kodi NFO
              </FilterPill>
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
            </div>

            {players.length > 0 && (
              <div className="flex items-center gap-2 text-ink-muted">
                <span>外置播放器:</span>
                <SelectField
                  aria-label="外置播放器选择"
                  value={selectedPlayer}
                  onChange={setSelectedPlayer}
                  className="h-7 text-[11px]"
                  options={players.map((pl) => ({ value: pl.id, label: pl.name }))}
                />
              </div>
            )}
          </>
        }
      />

      {/* Film Poster Grid */}
      {loading && items.length === 0 ? (
        <CardGridSkeleton count={12} aspect="poster" />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Film className="w-5 h-5" />}
          title="当前筛选条件下没有匹配的影片"
          description="尝试调整筛选条件，或在硬盘仓中挂载您的本地电影原盘 / 视频文件夹。"
          action={
            hasFilters ? (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                onClick={resetFilters}
              >
                重置筛选条件
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-4">
          {items.map((film) => (
            <button
              key={film.assetId}
              type="button"
              onClick={() => setSelectedFilm(film)}
              className="group relative text-left bg-surface border border-border-subtle hover:border-accent-border rounded-xl overflow-hidden transition-colors duration-150 ease-studio"
            >
              <div className="aspect-[2/3] w-full overflow-hidden relative bg-inset">
                {film.poster ? (
                  <img
                    src={apiUrl(film.poster)}
                    alt={film.title}
                    loading="lazy"
                    className="w-full h-full object-cover transition-transform duration-300 ease-studio group-hover:scale-105"
                  />
                ) : (
                  <div className="w-full h-full bg-elevated/40 flex items-center justify-center">
                    <Film className="w-9 h-9 text-ink-subtle" aria-hidden="true" />
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-canvas via-canvas/35 to-transparent" />

                {/* Top Spec Badges */}
                <div className="absolute top-2 left-2 right-2 flex items-start justify-between gap-1">
                  <div className="flex flex-wrap gap-1">
                    {film.quality && (
                      <Badge tone="accent" solid size="xs" mono>
                        {film.quality}
                      </Badge>
                    )}
                    {film.hdr && (
                      <Badge tone="warning" solid size="xs" mono>
                        {film.hdr}
                      </Badge>
                    )}
                    {film.container && (
                      <span className="px-1.5 py-0.5 bg-canvas/85 text-ink-secondary font-mono text-[11px] leading-none rounded border border-border-default">
                        {film.container}
                      </span>
                    )}
                  </div>

                  {film.alternateEditions && film.alternateEditions.length > 1 && (
                    <Badge
                      tone="neutral"
                      size="xs"
                      mono
                      icon={<Layers className="w-2.5 h-2.5 text-accent" aria-hidden="true" />}
                      className="bg-canvas/85 border-border-default"
                    >
                      {film.alternateEditions.length}版
                    </Badge>
                  )}
                </div>

                {/* Hover Play Cue */}
                <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-150">
                  <span className="w-11 h-11 rounded-full bg-accent text-accent-ink flex items-center justify-center">
                    <Play className="w-5 h-5 fill-current ml-0.5" />
                  </span>
                </div>

                {/* Bottom Title & Metadata */}
                <div className="absolute bottom-2.5 left-2.5 right-2.5 space-y-1">
                  <div className="text-[13px] font-semibold text-ink-primary group-hover:text-accent line-clamp-2 leading-snug transition-colors">
                    {film.title}
                    {yearSuffix(film.year)}
                  </div>
                  <div className="flex items-center justify-between gap-1.5 text-[11px] text-ink-secondary tabular-nums">
                    <span className="truncate flex items-center gap-1">
                      <Volume2 className="w-3 h-3 text-ink-muted shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        {film.audio || formatBytes(film.sizeBytes) || '—'}
                      </span>
                    </span>
                    <span className="shrink-0 flex items-center gap-1">
                      {film.favorite && (
                        <Heart className="w-3 h-3 text-danger fill-danger" aria-hidden="true" />
                      )}
                      {film.userRating ? (
                        <span className="text-warning font-mono inline-flex items-center gap-0.5">
                          <Star className="w-3 h-3 fill-warning" aria-hidden="true" />
                          {film.userRating}
                        </span>
                      ) : null}
                      {film.watched && (
                        <Eye className="w-3 h-3 text-bio" aria-hidden="true" />
                      )}
                    </span>
                  </div>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}

      <Pagination
        page={page}
        totalPages={totalPages}
        total={total}
        pageSize={PAGE_SIZE}
        unitLabel="部"
        onPageChange={setPage}
      />

      <FilmDetailModal
        film={selectedFilm}
        selectedPlayer={selectedPlayer}
        selectedPlayerName={selectedPlayerName}
        onClose={() => setSelectedFilm(null)}
        onUpdateCuration={updateCuration}
        onSwitchEdition={handleSwitchEdition}
        onScenesUpdated={handleScenesUpdated}
        onSendToTranscoder={onSendToTranscoder}
        onLibraryChanged={onLibraryChanged}
      />
    </div>
  );
};

export default TactileCinemaRail;
