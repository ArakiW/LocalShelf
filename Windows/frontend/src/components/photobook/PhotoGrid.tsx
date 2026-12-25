import React, { useState } from 'react';
import {
  Camera,
  Check,
  CheckSquare,
  Heart,
  Layers,
  Plus,
  RotateCcw,
  Square,
  Star,
} from 'lucide-react';
import { apiUrl } from '../../api';
import { Badge, Button, CardGridSkeleton, EmptyState } from '../ui';
import type { CollectionItem, PhotoItem } from '../../types';

export interface PhotoGridProps {
  items: PhotoItem[];
  loading: boolean;
  hasFilters: boolean;
  onResetFilters: () => void;
  selectMode: boolean;
  selectedIds: Set<string>;
  onToggleSelect: (assetId: string) => void;
  onSelectAllPage: () => void;
  onClearSelection: () => void;
  onOpenPhoto: (index: number) => void;
  onToggleFavorite: (photo: PhotoItem) => void;
  onBatchCurate: (patch: Record<string, unknown>, label: string) => void;
  collections: CollectionItem[];
}

export const PhotoGrid: React.FC<PhotoGridProps> = ({
  items,
  loading,
  hasFilters,
  onResetFilters,
  selectMode,
  selectedIds,
  onToggleSelect,
  onSelectAllPage,
  onClearSelection,
  onOpenPhoto,
  onToggleFavorite,
  onBatchCurate,
  collections,
}) => {
  const [batchTagInput, setBatchTagInput] = useState('');

  if (loading && items.length === 0) {
    return <CardGridSkeleton count={18} aspect="photo" />;
  }

  if (items.length === 0) {
    return (
      <EmptyState
        icon={<Camera className="w-5 h-5" />}
        title="当前筛选条件下没有匹配的照片"
        description={
          hasFilters
            ? '可尝试清除部分器材、年份或标签筛选条件以查看更多原片。'
            : '在“硬盘仓与体检”中添加摄影目录后，照片与 EXIF 参数会自动归档于此。'
        }
        action={
          hasFilters ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={onResetFilters}
              leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
            >
              重置全部筛选
            </Button>
          ) : undefined
        }
      />
    );
  }

  const submitBatchTag = () => {
    const trimmed = batchTagInput.trim();
    if (!trimmed) return;
    onBatchCurate({ addTags: [trimmed] }, `添加标签 #${trimmed}`);
    setBatchTagInput('');
  };

  return (
    <>
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 gap-3.5">
        {items.map((photo, idx) => {
          const isSelected = selectedIds.has(photo.assetId);
          return (
            <div
              key={photo.assetId}
              role="button"
              tabIndex={0}
              onClick={() => (selectMode ? onToggleSelect(photo.assetId) : onOpenPhoto(idx))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  if (selectMode) onToggleSelect(photo.assetId);
                  else onOpenPhoto(idx);
                }
              }}
              className={`group relative bg-surface border rounded-xl overflow-hidden cursor-pointer transition-colors duration-150 ease-studio ${
                isSelected
                  ? 'border-accent ring-1 ring-accent/40'
                  : 'border-border-subtle hover:border-border-strong'
              }`}
            >
              <div className="aspect-[4/3] w-full overflow-hidden relative bg-inset">
                <img
                  src={apiUrl(photo.thumbUrl || photo.url)}
                  loading="lazy"
                  alt={photo.title}
                  className="w-full h-full object-cover transition-transform duration-200 ease-studio group-hover:scale-[1.03]"
                />

                {/* Top Left Badges & Multi-Select Checkbox (zero backdrop-blur for 60 FPS scrolling) */}
                <div className="absolute top-2 left-2 flex items-center gap-1">
                  {selectMode && (
                    <span
                      className={`w-5 h-5 rounded-md flex items-center justify-center border ${
                        isSelected
                          ? 'bg-accent border-accent text-accent-ink'
                          : 'bg-shell/90 border-border-default text-ink-secondary'
                      }`}
                    >
                      {isSelected ? (
                        <CheckSquare className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <Square className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                    </span>
                  )}
                  {photo.hasRaw && (
                    <Badge tone="warning" solid size="xs" mono>
                      RAW
                    </Badge>
                  )}
                  {photo.burstGroupId && (
                    <Badge
                      tone="accent"
                      solid
                      size="xs"
                      mono
                      icon={<Layers className="w-3 h-3" aria-hidden="true" />}
                    >
                      {photo.burstCount && photo.burstCount > 1 ? photo.burstCount : 'Burst'}
                    </Badge>
                  )}
                </div>

                {/* Top Right Favorite Quick Button */}
                <button
                  type="button"
                  aria-label={photo.favorite ? '取消收藏' : '收藏照片'}
                  aria-pressed={!!photo.favorite}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleFavorite(photo);
                  }}
                  className={`absolute top-2 right-2 w-7 h-7 rounded-full border flex items-center justify-center transition-opacity duration-150 ${
                    photo.favorite
                      ? 'bg-danger text-danger-ink border-transparent opacity-100'
                      : 'bg-shell/85 border-border-subtle text-ink-secondary opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-danger'
                  }`}
                >
                  <Heart className={`w-3.5 h-3.5 ${photo.favorite ? 'fill-current' : ''}`} />
                </button>

                {/* Species Tag */}
                {photo.speciesZH && (
                  <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-1.5 bg-shell/90 px-2 py-1 rounded-lg border border-border-subtle text-[11px]">
                    <span className="font-semibold text-ink-primary truncate">{photo.speciesZH}</span>
                    <span className="text-bio font-mono tabular-nums shrink-0 flex items-center gap-0.5">
                      {photo.birdConfirmed ? (
                        <Check className="w-3 h-3" aria-label="已人工确认" />
                      ) : (
                        `${((photo.confidence || 0) * 100).toFixed(0)}%`
                      )}
                    </span>
                  </div>
                )}
              </div>

              <div className="px-2.5 py-2 space-y-1 bg-surface">
                <div className="flex items-center justify-between gap-1.5">
                  <div className="text-xs font-medium text-ink-primary truncate">{photo.title}</div>
                  {photo.userRating ? (
                    <span className="inline-flex items-center gap-0.5 text-[11px] text-warning font-mono tabular-nums shrink-0">
                      <Star className="w-3 h-3 fill-current" aria-hidden="true" />
                      {photo.userRating}
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center justify-between gap-1.5 text-[11px] text-ink-muted tabular-nums">
                  <span className="truncate">{photo.camera || photo.folder || '—'}</span>
                  <span className="shrink-0 font-mono">
                    {[photo.iso ? `ISO${photo.iso}` : null, photo.aperture].filter(Boolean).join(' · ')}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Floating Multi-Select Batch Curation Bar */}
      {selectMode && (
        <div className="sticky bottom-3 z-30 p-3 rounded-xl bg-elevated border border-accent-border shadow-overlay flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-accent tabular-nums">
              已选择 {selectedIds.size} 张
            </span>
            <Button variant="secondary" size="xs" onClick={onSelectAllPage}>
              全选本页 ({items.length})
            </Button>
            <Button variant="ghost" size="xs" onClick={onClearSelection}>
              清空
            </Button>
          </div>

          {selectedIds.size > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="danger"
                size="xs"
                onClick={() => onBatchCurate({ favorite: true }, '批量收藏')}
                leftIcon={<Heart className="w-3.5 h-3.5" />}
              >
                批量收藏
              </Button>

              <div className="flex items-center gap-0.5 px-2 h-7 rounded-lg bg-inset border border-border-default">
                <span className="text-[11px] text-ink-muted mr-1">评星:</span>
                {[1, 2, 3, 4, 5].map((st) => (
                  <button
                    key={st}
                    type="button"
                    aria-label={`批量设为 ${st} 星`}
                    title={`批量设为 ${st} 星`}
                    onClick={() => onBatchCurate({ rating: st }, `设为 ${st} 星`)}
                    className="p-0.5 text-warning hover:scale-110 transition-transform"
                  >
                    <Star className="w-3.5 h-3.5 fill-current" />
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1">
                <input
                  type="text"
                  value={batchTagInput}
                  aria-label="批量添加标签"
                  onChange={(e) => setBatchTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') submitBatchTag();
                  }}
                  placeholder="批量加标签..."
                  className="h-7 px-2.5 rounded-lg bg-inset border border-border-default text-xs text-ink-primary placeholder:text-ink-muted w-28"
                />
                <Button
                  variant="primary"
                  size="xs"
                  onClick={submitBatchTag}
                  leftIcon={<Plus className="w-3 h-3" />}
                >
                  标签
                </Button>
              </div>

              {collections.length > 0 && (
                <select
                  aria-label="批量加入影集"
                  defaultValue=""
                  onChange={(e) => {
                    const cid = e.target.value;
                    if (!cid) return;
                    const cname = collections.find((c) => c.id === cid)?.name || '影集';
                    onBatchCurate({ collectionId: cid }, `加入影集「${cname}」`);
                    e.target.value = '';
                  }}
                  className="h-7 px-2.5 rounded-lg bg-inset border border-border-default text-xs text-ink-primary"
                >
                  <option value="">加入影集...</option>
                  {collections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
};
