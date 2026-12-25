import React from 'react';
import { Bird, Images } from 'lucide-react';
import { apiUrl } from '../../api';
import type { Facets, PhotoLite } from '../../types';
import { EmptyState, Pagination, Panel, SearchInput, SegmentedControl, SelectField } from '../ui';

export type BirdInferenceMode = 'smart' | 'deep' | 'fast' | 'diagnostic';
export type PickerStatusFilter = 'all' | 'unanalyzed' | 'birds' | 'confirmed';

export interface BirdPhotoPickerProps {
  photos: PhotoLite[];
  total: number;
  page: number;
  totalPages: number;
  query: string;
  folder: string;
  status: PickerStatusFilter;
  facets: Facets;
  mode: BirdInferenceMode;
  usePersonalPrototypes: boolean;
  personalPrototypeSpeciesCount: number;
  bypassGate: boolean;
  selectedAsset: string | null;
  analyzing: boolean;
  onQueryChange: (value: string) => void;
  onFolderChange: (value: string) => void;
  onStatusChange: (value: PickerStatusFilter) => void;
  onPageChange: (page: number) => void;
  onModeChange: (mode: BirdInferenceMode) => void;
  onUsePersonalPrototypesChange: (value: boolean) => void;
  onBypassGateChange: (value: boolean) => void;
  onSelectPhoto: (photo: PhotoLite) => void;
}

const STATUS_OPTIONS = [
  { value: 'all', label: '全部' },
  { value: 'unanalyzed', label: '未识别' },
  { value: 'birds', label: '含鸟类' },
  { value: 'confirmed', label: '已确认' },
] as const;

const MODE_OPTIONS = [
  { value: 'smart', label: '智能多尺度 TTA' },
  { value: 'deep', label: '深度多鸟 14视图' },
  { value: 'fast', label: '极速双视图' },
  { value: 'diagnostic', label: '1:1 诊断' },
] as const;

export const BirdPhotoPicker: React.FC<BirdPhotoPickerProps> = ({
  photos,
  total,
  page,
  totalPages,
  query,
  folder,
  status,
  facets,
  mode,
  usePersonalPrototypes,
  personalPrototypeSpeciesCount,
  bypassGate,
  selectedAsset,
  analyzing,
  onQueryChange,
  onFolderChange,
  onStatusChange,
  onPageChange,
  onModeChange,
  onUsePersonalPrototypesChange,
  onBypassGateChange,
  onSelectPhoto,
}) => {
  const folderOptions = (facets.photoFolders || []).map((f) => ({
    value: f.value,
    label: `${f.value} (${f.count})`,
  }));

  return (
    <Panel padding="md" className="space-y-3">
      {/* Row 1: Library Photo Filters & Inference Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-ink-secondary font-semibold flex items-center gap-1.5 tabular-nums">
            <Images className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
            图库选片 ({total.toLocaleString()})
          </span>

          <SearchInput
            value={query}
            onChange={onQueryChange}
            placeholder="搜索文件名、鸟种、镜头..."
            className="w-48"
          />

          <SelectField
            value={folder}
            onChange={onFolderChange}
            options={folderOptions}
            placeholder="全部文件夹"
            aria-label="按文件夹筛选"
            className="max-w-[180px]"
          />

          <SegmentedControl
            size="xs"
            value={status}
            onChange={onStatusChange}
            options={STATUS_OPTIONS}
            ariaLabel="按识别状态筛选"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <SegmentedControl
            size="xs"
            tone="bio"
            value={mode}
            onChange={onModeChange}
            options={MODE_OPTIONS}
            ariaLabel="推理模式选择"
          />

          <label
            className="inline-flex items-center gap-1.5 text-[11px] text-warning cursor-pointer select-none"
            title="利用您已人工确认的鸟类照片离线微调原型特征"
          >
            <input
              type="checkbox"
              checked={usePersonalPrototypes}
              onChange={(e) => onUsePersonalPrototypesChange(e.target.checked)}
              className="rounded border-border-default bg-inset accent-amber-400"
            />
            <span className="tabular-nums">少样本增益 ({personalPrototypeSpeciesCount}种)</span>
          </label>

          <label className="inline-flex items-center gap-1.5 text-[11px] text-ink-secondary cursor-pointer select-none">
            <input
              type="checkbox"
              checked={bypassGate}
              onChange={(e) => onBypassGateChange(e.target.checked)}
              className="rounded border-border-default bg-inset accent-emerald-400"
            />
            <span>跳过非鸟过滤</span>
          </label>
        </div>
      </div>

      {/* Row 2: Paginated Photo Filmstrip */}
      {photos.length === 0 ? (
        <EmptyState
          compact
          icon={<Bird className="w-4 h-4" />}
          title="当前筛选条件下暂无照片"
          description="请调整搜索关键词、文件夹或状态筛选，或点击右上角上传本地鸟片。"
        />
      ) : (
        <div className="grid grid-cols-3 sm:grid-cols-6 lg:grid-cols-9 gap-2">
          {photos.map((p) => {
            const isSelected = selectedAsset === p.assetId;
            return (
              <button
                key={p.assetId}
                type="button"
                onClick={() => onSelectPhoto(p)}
                disabled={analyzing}
                title={p.filename}
                className={`relative rounded-lg overflow-hidden border text-left transition-colors duration-150 ease-studio disabled:opacity-60 bg-inset ${
                  isSelected
                    ? 'border-bio ring-1 ring-bio/50'
                    : 'border-border-subtle hover:border-accent-border'
                }`}
              >
                {p.thumbUrl ? (
                  <img
                    src={apiUrl(p.thumbUrl.replace(/size=\d+/, 'size=160'))}
                    alt={p.title}
                    loading="lazy"
                    className="w-full h-16 object-cover bg-inset block"
                  />
                ) : (
                  <div className="w-full h-16 bg-inset flex items-center justify-center">
                    <Bird className="w-4 h-4 text-ink-subtle" aria-hidden="true" />
                  </div>
                )}

                {p.speciesZH && (
                  <span
                    className={`absolute top-1 left-1 px-1.5 py-0.5 rounded text-[11px] leading-none font-semibold truncate max-w-[90%] ${
                      p.birdConfirmed
                        ? 'bg-bio text-bio-ink'
                        : 'bg-canvas/90 text-bio border border-bio-border'
                    }`}
                  >
                    {p.speciesZH}
                  </span>
                )}

                <div className="px-1.5 py-1 text-[11px] leading-tight text-ink-secondary truncate bg-shell">
                  {p.title}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Row 3: Compact Pagination */}
      {totalPages > 1 && (
        <div className="flex justify-end pt-1">
          <Pagination
            compact
            page={page}
            totalPages={totalPages}
            total={total}
            unitLabel="张"
            onPageChange={onPageChange}
          />
        </div>
      )}
    </Panel>
  );
};
