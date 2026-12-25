import React from 'react';
import { BarChart3, Camera } from 'lucide-react';
import { formatBytes } from '../../api';
import { Badge, EmptyState, KpiCard, Panel } from '../ui';
import type { LibraryHealth } from '../../types';

export interface LibraryHealthSectionProps {
  health: LibraryHealth | null;
}

export const LibraryHealthSection: React.FC<LibraryHealthSectionProps> = ({ health }) => {
  if (!health) return null;

  const totalMediaBytes = health.storageBytes?.total || 0;

  const storageRows = [
    {
      label: '电影与本地视频',
      bytes: health.storageBytes?.film || 0,
      count: health.counts?.films || 0,
      barCls: 'bg-accent',
    },
    {
      label: '摄影与 RAW 原片',
      bytes: health.storageBytes?.photo || 0,
      count: health.counts?.photos || 0,
      barCls: 'bg-bio',
    },
    {
      label: '剧集与动漫分集',
      bytes: health.storageBytes?.series || 0,
      count: health.counts?.series || 0,
      barCls: 'bg-ink-secondary',
    },
    {
      label: '无损音乐与黑胶专辑',
      bytes: health.storageBytes?.album || 0,
      count: health.counts?.albums || 0,
      barCls: 'bg-warning',
    },
  ];

  const topCameras = health.topCameras || [];
  const topLenses = health.topLenses || [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <Panel
        variant="surface"
        padding="md"
        className="lg:col-span-7"
        title={`全库容量与资产健康度 (总索引 ${formatBytes(totalMediaBytes)})`}
        icon={<BarChart3 className="w-4 h-4 text-accent" aria-hidden="true" />}
        headerRight={
          <Badge tone="neutral" mono>
            {(health.counts?.resources || 0).toLocaleString()} 文件
          </Badge>
        }
      >
        <div className="space-y-4">
          <div className="space-y-2.5 text-xs">
            {storageRows.map((row) => {
              const pct = totalMediaBytes > 0 ? (row.bytes / totalMediaBytes) * 100 : 0;
              return (
                <div key={row.label} className="space-y-1">
                  <div className="flex justify-between gap-2 tabular-nums">
                    <span className="text-ink-primary">
                      {row.label}{' '}
                      <span className="text-ink-muted">({row.count.toLocaleString()})</span>
                    </span>
                    <span className="font-mono text-ink-secondary shrink-0">
                      {formatBytes(row.bytes)} ({pct.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="h-1.5 bg-inset border border-border-subtle rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${row.barCls}`}
                      style={{ width: `${Math.max(pct, row.bytes > 0 ? 1 : 0)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-3 border-t border-border-subtle">
            <KpiCard
              compact
              label="RAW+JPEG 配对"
              value={(health.counts?.rawPairedPhotos || 0).toLocaleString()}
              tone="warning"
            />
            <KpiCard
              compact
              label="已识别鸟种"
              value={health.counts?.birdSpecies || 0}
              suffix={`种 / ${health.counts?.birdPhotos || 0} 张`}
              tone="bio"
            />
            <KpiCard
              compact
              label="个人收藏"
              value={(health.counts?.favorites || 0).toLocaleString()}
              tone="danger"
            />
            <KpiCard
              compact
              label="星级评分资产"
              value={(health.counts?.rated || 0).toLocaleString()}
              tone="accent"
            />
          </div>
        </div>
      </Panel>

      <Panel
        variant="surface"
        padding="md"
        className="lg:col-span-5"
        title="主力摄影机身与镜头统计"
        icon={<Camera className="w-4 h-4 text-bio" aria-hidden="true" />}
      >
        {topCameras.length > 0 ? (
          <div className="space-y-3.5 text-xs">
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-ink-muted">常用机身</div>
              {topCameras.slice(0, 5).map((cam) => (
                <div key={cam.name} className="flex items-center justify-between gap-2">
                  <span className="text-ink-primary truncate">{cam.name}</span>
                  <span className="font-mono tabular-nums text-accent shrink-0">
                    {cam.count.toLocaleString()} 张
                  </span>
                </div>
              ))}
            </div>

            {topLenses.length > 0 && (
              <div className="space-y-1.5 pt-3 border-t border-border-subtle">
                <div className="text-[11px] font-semibold text-ink-muted">常用镜头</div>
                {topLenses.slice(0, 5).map((lens) => (
                  <div key={lens.name} className="flex items-center justify-between gap-2">
                    <span className="text-ink-secondary truncate">{lens.name}</span>
                    <span className="font-mono tabular-nums text-bio shrink-0">
                      {lens.count.toLocaleString()} 张
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <EmptyState
            compact
            icon={<Camera className="w-5 h-5" />}
            title="暂无 EXIF 器材统计"
            description="挂载包含 EXIF 元数据的摄影文件夹后，自动统计常用机身与镜头分布。"
          />
        )}
      </Panel>
    </div>
  );
};
