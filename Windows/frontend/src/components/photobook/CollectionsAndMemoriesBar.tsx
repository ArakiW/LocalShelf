import React, { useState } from 'react';
import { Calendar, Download, FolderPlus, Sparkles, Trash2, X } from 'lucide-react';
import { apiUrl } from '../../api';
import { Button, FilterPill, Panel } from '../ui';
import type { CollectionItem, OnThisDayData, PhotoItem, TimelineData } from '../../types';

export interface CollectionsAndMemoriesBarProps {
  collections: CollectionItem[];
  activeCollectionId: string;
  onSelectCollection: (id: string) => void;
  onCreateCollection: (name: string) => Promise<void>;
  onExportCollection: (id: string) => void;
  onDeleteCollection: (id: string) => void;
  onThisDay: OnThisDayData | null;
  onOpenMemoryPhoto: (photo: PhotoItem) => void;
  onJumpYearMonth: (year: string, month: string) => void;
  timeline: TimelineData | null;
  activeYear: string;
  activeMonth: string;
  onSelectYear: (year: string) => void;
  onSelectMonth: (month: string) => void;
}

export const CollectionsAndMemoriesBar: React.FC<CollectionsAndMemoriesBarProps> = ({
  collections,
  activeCollectionId,
  onSelectCollection,
  onCreateCollection,
  onExportCollection,
  onDeleteCollection,
  onThisDay,
  onOpenMemoryPhoto,
  onJumpYearMonth,
  timeline,
  activeYear,
  activeMonth,
  onSelectYear,
  onSelectMonth,
}) => {
  const [showNewCol, setShowNewCol] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [creating, setCreating] = useState(false);
  const [showMemories, setShowMemories] = useState(true);

  const handleCreate = async () => {
    const trimmed = newColName.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    try {
      await onCreateCollection(trimmed);
      setNewColName('');
      setShowNewCol(false);
    } finally {
      setCreating(false);
    }
  };

  const activeTimelineYear = activeYear
    ? timeline?.years.find((y) => y.year === activeYear)
    : undefined;

  return (
    <div className="space-y-3">
      {/* Collections Strip */}
      <Panel padding="sm" className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-ink-muted mr-1">影集:</span>
          <FilterPill
            active={!activeCollectionId}
            onClick={() => onSelectCollection('')}
          >
            全部照片
          </FilterPill>

          {collections.map((col) => (
            <FilterPill
              key={col.id}
              active={activeCollectionId === col.id}
              count={col.itemCount}
              onClick={() => onSelectCollection(activeCollectionId === col.id ? '' : col.id)}
            >
              {col.name}
            </FilterPill>
          ))}

          {showNewCol ? (
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                value={newColName}
                aria-label="新影集名称"
                onChange={(e) => setNewColName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleCreate();
                  if (e.key === 'Escape') setShowNewCol(false);
                }}
                placeholder="输入影集名称..."
                className="h-7 px-2.5 rounded-lg bg-inset border border-accent-border text-xs text-ink-primary placeholder:text-ink-muted w-36"
              />
              <Button variant="primary" size="xs" loading={creating} onClick={() => void handleCreate()}>
                创建
              </Button>
              <Button
                variant="ghost"
                size="xs"
                iconOnly
                aria-label="取消新建影集"
                onClick={() => setShowNewCol(false)}
                leftIcon={<X className="w-3.5 h-3.5" />}
              />
            </div>
          ) : (
            <Button
              variant="secondary"
              size="xs"
              onClick={() => setShowNewCol(true)}
              leftIcon={<FolderPlus className="w-3.5 h-3.5 text-accent" />}
            >
              新建影集
            </Button>
          )}
        </div>

        {activeCollectionId && (
          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              variant="bio"
              size="xs"
              onClick={() => onExportCollection(activeCollectionId)}
              title="ADR-001 安全只读导出：仅复制原片到 LocalShelfCatalog/exports，绝不改动源目录"
              leftIcon={<Download className="w-3.5 h-3.5" />}
            >
              导出安全副本
            </Button>
            <Button
              variant="danger"
              size="xs"
              iconOnly
              aria-label="删除当前影集"
              title="删除当前影集（不删除源照片）"
              onClick={() => onDeleteCollection(activeCollectionId)}
              leftIcon={<Trash2 className="w-3.5 h-3.5" />}
            />
          </div>
        )}
      </Panel>

      {/* On This Day (那年今日) Memories Strip */}
      {onThisDay && onThisDay.total > 0 && (
        <Panel padding="sm" className="space-y-2.5 border-warning-border">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs min-w-0">
              <Sparkles className="w-4 h-4 text-warning shrink-0" aria-hidden="true" />
              <span className="font-semibold text-ink-primary shrink-0">
                那年今日 · {onThisDay.month}月{onThisDay.day}日
              </span>
              <span className="text-[11px] text-ink-muted truncate tabular-nums">
                {onThisDay.exactMatch ? '历史同日回忆' : '历史同期回忆 (±2天)'} · 跨越{' '}
                {onThisDay.years?.length || 0} 个年份共 {onThisDay.total} 张
              </span>
            </div>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setShowMemories((v) => !v)}
            >
              {showMemories ? '收起' : '展开回忆'}
            </Button>
          </div>

          {showMemories && (
            <div className="flex gap-2.5 overflow-x-auto pb-1">
              {(onThisDay.years || []).map((yr) => (
                <div
                  key={String(yr.year)}
                  className="shrink-0 p-2 rounded-xl bg-inset border border-border-subtle hover:border-border-strong transition-colors space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-3 text-[11px]">
                    <button
                      type="button"
                      onClick={() => onJumpYearMonth(String(yr.year), String(onThisDay.month))}
                      className="font-semibold text-warning hover:underline flex items-center gap-1"
                    >
                      <span className="tabular-nums">{yr.year} 年</span>
                      {yr.yearsAgo > 0 && (
                        <span className="text-ink-muted font-normal tabular-nums">
                          ({yr.yearsAgo}年前)
                        </span>
                      )}
                    </button>
                    <span className="font-mono text-ink-muted tabular-nums">{yr.count} 张</span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {(yr.photos || []).slice(0, 4).map((mp) => (
                      <button
                        key={mp.assetId}
                        type="button"
                        onClick={() => onOpenMemoryPhoto(mp)}
                        title={`放大检视: ${yr.year}年 · ${mp.title}${mp.speciesZH ? ` (${mp.speciesZH})` : ''}`}
                        className="w-16 h-12 rounded-lg overflow-hidden border border-border-subtle hover:border-accent shrink-0 relative group bg-canvas"
                      >
                        <img
                          src={apiUrl((mp.thumbUrl || mp.url).replace(/size=\d+/, 'size=160'))}
                          alt={mp.title}
                          loading="lazy"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-150"
                        />
                        {mp.speciesZH && (
                          <span className="absolute bottom-0 inset-x-0 bg-shell/90 text-[11px] leading-tight text-bio truncate px-1 py-0.5 text-center">
                            {mp.speciesZH}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      )}

      {/* Year × Month Timeline Scrubber */}
      {timeline && timeline.years && timeline.years.length > 0 && (
        <Panel padding="sm" className="space-y-2">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <span className="text-[11px] font-semibold text-ink-muted flex items-center gap-1.5 shrink-0 mr-1">
              <Calendar className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
              时间轴:
            </span>
            <FilterPill
              active={!activeYear}
              onClick={() => onSelectYear('')}
            >
              全部年份
            </FilterPill>
            {timeline.years.map((y) => (
              <FilterPill
                key={y.year}
                active={activeYear === y.year}
                count={y.total.toLocaleString()}
                onClick={() => onSelectYear(activeYear === y.year ? '' : y.year)}
              >
                {y.year}
              </FilterPill>
            ))}
          </div>

          {activeTimelineYear && activeTimelineYear.months.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pt-2 border-t border-border-subtle">
              <span className="text-[11px] text-ink-muted shrink-0 mr-1 tabular-nums">
                {activeYear}年月份:
              </span>
              <FilterPill
                active={!activeMonth}
                onClick={() => onSelectMonth('')}
              >
                全年
              </FilterPill>
              {activeTimelineYear.months.map((m) => (
                <FilterPill
                  key={m.month}
                  active={activeMonth === String(m.month)}
                  count={m.count.toLocaleString()}
                  onClick={() =>
                    onSelectMonth(activeMonth === String(m.month) ? '' : String(m.month))
                  }
                >
                  {m.month}月
                </FilterPill>
              ))}
            </div>
          )}
        </Panel>
      )}
    </div>
  );
};
