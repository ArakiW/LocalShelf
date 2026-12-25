import React, { useCallback, useEffect, useState } from 'react';
import { Camera, CheckSquare, RotateCcw, Square } from 'lucide-react';
import {
  apiGet,
  apiSend,
  buildQuery,
  formatBytes,
  isAbortError,
  revealInExplorer,
} from '../api';
import { useFacets } from '../hooks';
import { Button, Pagination, SelectField, StudioHeader, useToast } from './ui';
import { CollectionsAndMemoriesBar } from './photobook/CollectionsAndMemoriesBar';
import { PhotoFilterToolbar, PhotoFiltersState } from './photobook/PhotoFilterToolbar';
import { PhotoGrid } from './photobook/PhotoGrid';
import { PhotoLoupeModal } from './photobook/PhotoLoupeModal';
import type { CollectionItem, OnThisDayData, PhotoItem, TimelineData } from '../types';

interface Props {
  photos?: PhotoItem[];
  onIdentifyBird?: (assetId: string) => void;
  onLibraryChanged?: () => void;
}

const DEFAULT_FILTERS: PhotoFiltersState = {
  q: '',
  folder: '',
  camera: '',
  lens: '',
  year: '',
  cityZH: '',
  species: '',
  hasRaw: false,
  hasBird: false,
  telephoto200: false,
  hasGps: false,
  favorite: false,
  burstOnly: false,
};

const SORT_OPTIONS = [
  { value: 'date_desc', label: '按拍摄时间 (最新)' },
  { value: 'date_asc', label: '按拍摄时间 (最早)' },
  { value: 'rating_desc', label: '按星级 / 收藏优先' },
  { value: 'confidence_desc', label: '按鸟类识别置信度' },
  { value: 'name_asc', label: '按文件名 A-Z' },
];

export const PhotobookWorkbench: React.FC<Props> = ({ onIdentifyBird, onLibraryChanged }) => {
  const { facets } = useFacets();
  const toast = useToast();

  const [items, setItems] = useState<PhotoItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);

  // Filters, Timeline & Collections
  const [filters, setFilters] = useState<PhotoFiltersState>(DEFAULT_FILTERS);
  const [month, setMonth] = useState('');
  const [collectionId, setCollectionId] = useState('');
  const [sort, setSort] = useState('date_desc');
  const [reloadTick, setReloadTick] = useState(0);

  const [timeline, setTimeline] = useState<TimelineData | null>(null);
  const [onThisDay, setOnThisDay] = useState<OnThisDayData | null>(null);
  const [collections, setCollections] = useState<CollectionItem[]>([]);

  // Batch Multi-Select
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Loupe Lightbox
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [pinnedPhoto, setPinnedPhoto] = useState<PhotoItem | null>(null);

  const activePhoto = pinnedPhoto || (activeIdx !== null ? items[activeIdx] || null : null);

  const closeLightbox = useCallback(() => {
    setActiveIdx(null);
    setPinnedPhoto(null);
  }, []);

  const loadCollections = useCallback(() => {
    apiGet<CollectionItem[]>('/api/collections')
      .then((list) => setCollections(Array.isArray(list) ? list : []))
      .catch(() => {});
  }, []);

  // Load initial collections, timeline scrubber & "On This Day" memories with AbortController
  useEffect(() => {
    const controller = new AbortController();
    apiGet<CollectionItem[]>('/api/collections', controller.signal)
      .then((list) => !controller.signal.aborted && setCollections(Array.isArray(list) ? list : []))
      .catch(() => {});
    apiGet<TimelineData>('/api/photos/timeline', controller.signal)
      .then((t) => !controller.signal.aborted && setTimeline(t))
      .catch(() => {});
    apiGet<OnThisDayData>('/api/photos/on-this-day', controller.signal)
      .then((m) => !controller.signal.aborted && setOnThisDay(m))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  // Paginated photo query with debounce + AbortController cancellation
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      const qs = buildQuery({
        q: filters.q,
        folder: filters.folder,
        camera: filters.camera,
        lens: filters.lens,
        year: filters.year,
        month,
        cityZH: filters.cityZH,
        species: filters.species,
        collectionId,
        minFocalLength: filters.telephoto200 ? 200 : undefined,
        hasRaw: filters.hasRaw || undefined,
        hasBird: filters.hasBird || undefined,
        hasGps: filters.hasGps || undefined,
        favorite: filters.favorite || undefined,
        burstOnly: filters.burstOnly || undefined,
        sort,
        page,
        pageSize: 60,
      });

      apiGet<{ items?: PhotoItem[]; total?: number; totalPages?: number }>(
        `/api/photos${qs}`,
        controller.signal
      )
        .then((res) => {
          if (controller.signal.aborted) return;
          setItems(res.items || []);
          setTotal(res.total || 0);
          setTotalPages(res.totalPages || 1);
        })
        .catch((err) => {
          if (!isAbortError(err)) {
            /* preserve last grid state on transient backend error */
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 120);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [filters, month, collectionId, sort, page, reloadTick]);

  const patchFilters = useCallback((patch: Partial<PhotoFiltersState>) => {
    setFilters((prev) => ({ ...prev, ...patch }));
    if (patch.year !== undefined) setMonth('');
    setPage(1);
  }, []);

  const resetFilters = useCallback(() => {
    setFilters(DEFAULT_FILTERS);
    setMonth('');
    setCollectionId('');
    setSort('date_desc');
    setPage(1);
  }, []);

  const updateCuration = useCallback(
    async (photo: PhotoItem, patch: Record<string, unknown>) => {
      try {
        const updated = await apiSend<{
          rating?: number;
          favorite?: boolean;
          tags?: string[];
          notes?: string;
        }>('POST', '/api/curation', { assetId: photo.assetId, ...patch });

        const applyPatch = (it: PhotoItem): PhotoItem =>
          it.assetId === photo.assetId
            ? {
                ...it,
                userRating: updated.rating,
                favorite: updated.favorite,
                tags: updated.tags,
                notes: updated.notes,
              }
            : it;

        setItems((prev) => prev.map(applyPatch));
        setPinnedPhoto((cur) => (cur ? applyPatch(cur) : cur));
        onLibraryChanged?.();
      } catch (e: unknown) {
        toast.error(e instanceof Error ? e.message : '保存整理状态失败');
      }
    },
    [onLibraryChanged, toast]
  );

  // Fixes bug: keeps BOTH `items` and `pinnedPhoto` ("那年今日" memories) in sync!
  const togglePhotoCollection = useCallback(
    async (photo: PhotoItem, cid: string) => {
      const has = (photo.collectionIds || []).includes(cid);
      try {
        await apiSend('POST', '/api/collections/items', {
          collectionId: cid,
          assetId: photo.assetId,
          action: has ? 'remove' : 'add',
        });

        const applyCol = (it: PhotoItem): PhotoItem => {
          if (it.assetId !== photo.assetId) return it;
          const next = has
            ? (it.collectionIds || []).filter((id) => id !== cid)
            : Array.from(new Set([...(it.collectionIds || []), cid]));
          return { ...it, collectionIds: next };
        };

        setItems((prev) => prev.map(applyCol));
        setPinnedPhoto((cur) => (cur ? applyCol(cur) : cur));
        loadCollections();
      } catch (e: unknown) {
        toast.error(e instanceof Error ? e.message : '更新影集归属失败');
      }
    },
    [loadCollections, toast]
  );

  const createCollection = useCallback(
    async (name: string) => {
      try {
        await apiSend<CollectionItem>('POST', '/api/collections', { name });
        loadCollections();
        toast.success(`已创建影集「${name}」，可在批量整理或放大视图中添加照片`);
      } catch (e: unknown) {
        toast.error(e instanceof Error ? e.message : '创建影集失败');
      }
    },
    [loadCollections, toast]
  );

  const deleteCollection = useCallback(
    async (cid: string) => {
      try {
        await apiSend('DELETE', `/api/collections?id=${encodeURIComponent(cid)}`);
        if (collectionId === cid) setCollectionId('');
        loadCollections();
        setReloadTick((t) => t + 1);
        toast.info('已删除影集（原始照片不受影响）');
      } catch (e: unknown) {
        toast.error(e instanceof Error ? e.message : '删除影集失败');
      }
    },
    [collectionId, loadCollections, toast]
  );

  const exportCollection = useCallback(
    async (cid: string) => {
      try {
        const resp = await apiSend<{
          collectionName: string;
          exportedCount: number;
          totalBytes: number;
          outputDir?: string;
        }>('POST', '/api/collections/export', { collectionId: cid });
        toast.success(
          `已安全导出影集「${resp.collectionName}」共 ${resp.exportedCount} 个文件 (${formatBytes(resp.totalBytes)})`,
          resp.outputDir
            ? {
                actionLabel: '打开导出目录',
                onAction: () => {
                  void revealInExplorer({ path: resp.outputDir! });
                },
              }
            : undefined
        );
      } catch (e: unknown) {
        toast.error(`导出失败: ${e instanceof Error ? e.message : '未知错误'}`);
      }
    },
    [toast]
  );

  const runBatchCurate = useCallback(
    async (patch: Record<string, unknown>, label: string) => {
      const ids = Array.from(selectedIds);
      if (!ids.length) return;
      try {
        await apiSend('POST', '/api/curation/batch', { assetIds: ids, ...patch });
        toast.success(`已对 ${ids.length} 张照片完成：${label}`);
        setReloadTick((t) => t + 1);
        loadCollections();
        onLibraryChanged?.();
      } catch (e: unknown) {
        toast.error(`批量操作失败: ${e instanceof Error ? e.message : '未知错误'}`);
      }
    },
    [selectedIds, loadCollections, onLibraryChanged, toast]
  );

  const hasFilters = Boolean(
    filters.q ||
      filters.folder ||
      filters.camera ||
      filters.lens ||
      filters.year ||
      month ||
      filters.cityZH ||
      filters.telephoto200 ||
      filters.species ||
      collectionId ||
      filters.hasRaw ||
      filters.hasBird ||
      filters.hasGps ||
      filters.favorite ||
      filters.burstOnly
  );

  return (
    <div className="space-y-4">
      <StudioHeader
        icon={Camera}
        title="相册与 RAW 摄影工坊"
        subtitleEn="Photobook & RAW Workbench"
        description={
          <>
            RAW+JPEG/HEIC 联合配对 · 影集与安全副本导出 · 多选批量整理 · RGB 实时直方图与合焦锐度 · 共{' '}
            <span className="font-mono text-ink-primary tabular-nums">{total.toLocaleString()}</span> 张
          </>
        }
        actions={
          <>
            <Button
              variant={selectMode ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => {
                setSelectMode((v) => {
                  if (v) setSelectedIds(new Set());
                  return !v;
                });
              }}
              leftIcon={
                selectMode ? (
                  <CheckSquare className="w-3.5 h-3.5" />
                ) : (
                  <Square className="w-3.5 h-3.5" />
                )
              }
            >
              {selectMode ? `批量整理中 (${selectedIds.size})` : '批量整理'}
            </Button>

            <SelectField
              aria-label="照片排序方式"
              value={sort}
              onChange={(nextSort) => {
                setSort(nextSort);
                setPage(1);
              }}
              options={SORT_OPTIONS}
            />

            {hasFilters && (
              <Button
                variant="ghost"
                size="sm"
                onClick={resetFilters}
                leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
              >
                重置筛选
              </Button>
            )}
          </>
        }
      />

      <CollectionsAndMemoriesBar
        collections={collections}
        activeCollectionId={collectionId}
        onSelectCollection={(cid) => {
          setCollectionId(cid);
          setPage(1);
        }}
        onCreateCollection={createCollection}
        onExportCollection={(cid) => void exportCollection(cid)}
        onDeleteCollection={(cid) => void deleteCollection(cid)}
        onThisDay={onThisDay}
        onOpenMemoryPhoto={(mp) => {
          setActiveIdx(null);
          setPinnedPhoto(mp);
        }}
        onJumpYearMonth={(yr, mo) => {
          setFilters((prev) => ({ ...prev, year: yr }));
          setMonth(mo);
          setPage(1);
        }}
        timeline={timeline}
        activeYear={filters.year}
        activeMonth={month}
        onSelectYear={(yr) => {
          setFilters((prev) => ({ ...prev, year: yr }));
          setMonth('');
          setPage(1);
        }}
        onSelectMonth={(mo) => {
          setMonth(mo);
          setPage(1);
        }}
      />

      <PhotoFilterToolbar
        filters={filters}
        facets={facets}
        loading={loading}
        onPatch={patchFilters}
      />

      <PhotoGrid
        items={items}
        loading={loading}
        hasFilters={hasFilters}
        onResetFilters={resetFilters}
        selectMode={selectMode}
        selectedIds={selectedIds}
        onToggleSelect={(aid) =>
          setSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(aid)) next.delete(aid);
            else next.add(aid);
            return next;
          })
        }
        onSelectAllPage={() => setSelectedIds(new Set(items.map((x) => x.assetId)))}
        onClearSelection={() => setSelectedIds(new Set())}
        onOpenPhoto={(idx) => {
          setPinnedPhoto(null);
          setActiveIdx(idx);
        }}
        onToggleFavorite={(photo) => void updateCuration(photo, { favorite: !photo.favorite })}
        onBatchCurate={(patch, label) => void runBatchCurate(patch, label)}
        collections={collections}
      />

      <Pagination
        page={page}
        totalPages={totalPages}
        total={total}
        pageSize={60}
        unitLabel="张"
        onPageChange={setPage}
      />

      <PhotoLoupeModal
        activePhoto={activePhoto}
        activeIdx={activeIdx}
        items={items}
        collections={collections}
        onClose={closeLightbox}
        onSelectIndex={(idx) => {
          setPinnedPhoto(null);
          setActiveIdx(idx);
        }}
        onPinPhoto={(photo) => {
          setActiveIdx(null);
          setPinnedPhoto(photo);
        }}
        onUpdateCuration={updateCuration}
        onToggleCollection={togglePhotoCollection}
        onIdentifyBird={onIdentifyBird}
      />
    </div>
  );
};
