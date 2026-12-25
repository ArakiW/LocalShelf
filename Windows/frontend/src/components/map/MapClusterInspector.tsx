import React from 'react';
import { Bird, Camera, ExternalLink, MapPin, ZoomIn } from 'lucide-react';
import { apiUrl } from '../../api';
import { externalMapUrls } from '../../utils/geoCoords';
import { Badge, Button, EmptyState, KpiCard, Panel, ProtectionBadge } from '../ui';
import type { DynamicCluster, MapPhotoPoint } from '../../types';

const fmtCoord = (v: number, pos: string, neg: string) =>
  `${Math.abs(v).toFixed(5)}°${v >= 0 ? pos : neg}`;

export interface MapClusterInspectorProps {
  cluster: DynamicCluster | null;
  onZoomIntoCluster: () => void;
  onSelectPhoto: (photo: MapPhotoPoint) => void;
}

export const MapClusterInspector: React.FC<MapClusterInspectorProps> = ({
  cluster,
  onZoomIntoCluster,
  onSelectPhoto,
}) => {
  if (!cluster) {
    return (
      <Panel className="lg:col-span-4 max-h-[612px] flex items-center justify-center">
        <EmptyState
          compact
          icon={<MapPin className="w-5 h-5" />}
          title="尚未选定地图热点"
          description="点击左侧地图上的照片气泡，即可查看该地点坐标、识别鸟种与实拍大图。"
          className="border-none bg-transparent"
        />
      </Panel>
    );
  }

  const extUrls = externalMapUrls(cluster.lat, cluster.lng, cluster.label);

  return (
    <Panel className="lg:col-span-4 max-h-[612px] flex flex-col min-h-0">
      <div className="space-y-3.5 overflow-y-auto pr-1 flex-1 min-h-0">
        {/* Title, Coordinates & External Map Links */}
        <div className="border-b border-border-subtle pb-3 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-ink-primary leading-tight truncate flex items-center gap-1.5">
                {cluster.flag ? (
                  <span aria-hidden="true">{cluster.flag}</span>
                ) : (
                  <MapPin className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
                )}
                <span className="truncate">{cluster.label}</span>
              </h2>
              {cluster.subtitle && (
                <div className="text-[11px] text-ink-muted truncate mt-0.5">{cluster.subtitle}</div>
              )}
              <div className="text-[11px] font-mono tabular-nums text-bio mt-1">
                {fmtCoord(cluster.lat, 'N', 'S')}, {fmtCoord(cluster.lng, 'E', 'W')}
              </div>
            </div>

            {cluster.points.length > 1 && (
              <Button
                variant="secondary"
                size="xs"
                onClick={onZoomIntoCluster}
                title="放大地图展开此聚类的精确坐标点"
                leftIcon={<ZoomIn className="w-3.5 h-3.5 text-accent" />}
              >
                展开区域
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-ink-muted">外部定位:</span>
            {[
              { label: 'Google 地图', href: extUrls.google },
              { label: '百度地图', href: extUrls.baidu },
              { label: '高德地图', href: extUrls.gaode },
            ].map((link) => (
              <a
                key={link.label}
                href={link.href}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-inset hover:bg-elevated border border-border-subtle text-ink-secondary hover:text-accent transition-colors"
              >
                {link.label}
                <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
              </a>
            ))}
          </div>
        </div>

        {/* Summary KPIs */}
        <div className="grid grid-cols-2 gap-2.5">
          <KpiCard
            compact
            label="区域照片 / 鸟类"
            value={
              <span className="inline-flex items-center gap-1.5">
                <span>{cluster.points.length} 张</span>
                {cluster.birdCount > 0 && (
                  <span className="inline-flex items-center gap-0.5 text-xs text-bio">
                    <Bird className="w-3.5 h-3.5" aria-hidden="true" />
                    {cluster.birdCount}
                  </span>
                )}
              </span>
            }
          />
          <KpiCard
            compact
            label="拍摄时间跨度"
            tone="accent"
            value={<span className="text-xs font-mono truncate block">{cluster.dateSpan}</span>}
          />
        </div>

        {/* Observed Bird Species */}
        {cluster.topSpecies.length > 0 && (
          <Panel variant="bio" padding="sm" className="space-y-2">
            <div className="text-[11px] font-semibold text-bio flex items-center gap-1.5">
              <Bird className="w-3.5 h-3.5" aria-hidden="true" />
              此观测点已识别鸟种 ({cluster.topSpecies.length})
            </div>
            <div className="flex flex-wrap gap-1.5">
              {cluster.topSpecies.map((s) => (
                <Badge key={s.name} tone="bio" size="xs" mono>
                  <ProtectionBadge level={s.protectionLevel} compact />
                  <span>
                    {s.name} ({s.count})
                  </span>
                </Badge>
              ))}
            </div>
          </Panel>
        )}

        {/* Photos Grid in this Cluster */}
        <div className="space-y-2">
          <div className="text-[11px] text-ink-muted font-medium flex items-center justify-between">
            <span className="tabular-nums">此区域实拍照片 ({cluster.points.length})</span>
            <span>点击预览大图 / AI 识鸟</span>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {cluster.points.slice(0, 48).map((ph) => (
              <button
                key={ph.assetId}
                type="button"
                onClick={() => onSelectPhoto(ph)}
                title={`${ph.title}${ph.speciesZH ? ` · ${ph.speciesZH}` : ''}`}
                className="group relative aspect-square rounded-lg overflow-hidden border border-border-subtle hover:border-accent bg-inset transition-colors"
              >
                {ph.thumbUrl ? (
                  <img
                    src={apiUrl(ph.thumbUrl)}
                    alt={ph.title}
                    loading="lazy"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-150"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center">
                    <Camera className="w-5 h-5 text-ink-subtle" aria-hidden="true" />
                  </div>
                )}
                {ph.speciesZH && (
                  <span className="absolute bottom-0 inset-x-0 bg-shell/90 text-[11px] leading-tight text-bio font-medium truncate px-1 py-0.5">
                    {ph.speciesZH}
                  </span>
                )}
              </button>
            ))}
          </div>

          {cluster.points.length > 48 && (
            <div className="text-[11px] text-center text-ink-muted pt-1">
              仅展示前 48 张；点击“展开区域”或在地图上放大可细分更精确位置。
            </div>
          )}
        </div>
      </div>
    </Panel>
  );
};
