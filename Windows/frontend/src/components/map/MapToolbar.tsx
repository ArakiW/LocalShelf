import React from 'react';
import { Download, Heart, Layers, Maximize2, Route } from 'lucide-react';
import { API_BASE, buildQuery } from '../../api';
import { MAP_PROVIDERS, MapProviderId } from '../../utils/geoCoords';
import { Badge, Button, FilterPill, SearchInput, SelectField, Toolbar } from '../ui';
import type { MapPointsResponse } from '../../types';

export interface MapToolbarProps {
  providerId: MapProviderId;
  onSelectProvider: (id: MapProviderId) => void;
  showRoute: boolean;
  onToggleRoute: () => void;
  onFitBounds: () => void;
  hasPoints: boolean;
  exportQuery: Record<string, string | undefined>;
  searchText: string;
  onSearchTextChange: (v: string) => void;
  cityFilter: string;
  onCityFilterChange: (v: string) => void;
  yearFilter: string;
  onYearFilterChange: (v: string) => void;
  speciesFilter: string;
  onSpeciesFilterChange: (v: string) => void;
  favOnly: boolean;
  onToggleFavOnly: () => void;
  mapData: MapPointsResponse | null;
  loading: boolean;
  coordBadge: string;
  currentZoom: number;
}

export const MapToolbar: React.FC<MapToolbarProps> = ({
  providerId,
  onSelectProvider,
  showRoute,
  onToggleRoute,
  onFitBounds,
  hasPoints,
  exportQuery,
  searchText,
  onSearchTextChange,
  cityFilter,
  onCityFilterChange,
  yearFilter,
  onYearFilterChange,
  speciesFilter,
  onSpeciesFilterChange,
  favOnly,
  onToggleFavOnly,
  mapData,
  loading,
  coordBadge,
  currentZoom,
}) => {
  const gpxHref = `${API_BASE}/api/map/export${buildQuery({ ...exportQuery, format: 'gpx' })}`;
  const kmlHref = `${API_BASE}/api/map/export${buildQuery({ ...exportQuery, format: 'kml' })}`;

  return (
    <Toolbar
      primary={
        <div className="w-full flex flex-wrap items-center justify-between gap-2">
          {/* Real Basemap Provider Switcher */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-ink-muted flex items-center gap-1.5 mr-1">
              <Layers className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
              底图源:
            </span>
            {MAP_PROVIDERS.map((mp) => (
              <FilterPill
                key={mp.id}
                active={providerId === mp.id}
                onClick={() => onSelectProvider(mp.id)}
              >
                {mp.shortLabel}
              </FilterPill>
            ))}
          </div>

          {/* Route + Fit Bounds + GPX/KML Export */}
          <div className="flex flex-wrap items-center gap-1.5">
            <FilterPill
              active={showRoute}
              icon={<Route className="w-3.5 h-3.5" aria-hidden="true" />}
              onClick={onToggleRoute}
            >
              行程轨迹线
            </FilterPill>

            <Button
              variant="secondary"
              size="xs"
              disabled={!hasPoints}
              onClick={onFitBounds}
              leftIcon={<Maximize2 className="w-3.5 h-3.5 text-accent" />}
            >
              全景适配
            </Button>

            <a
              href={gpxHref}
              download="localshelf_footprints.gpx"
              title="导出标准 GPX 1.1 轨迹（兼容两步路/奥维地图/Garmin）"
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-elevated hover:bg-elevated/80 border border-border-default hover:border-border-strong text-[11px] font-mono text-ink-primary transition-colors"
            >
              <Download className="w-3 h-3 text-accent" aria-hidden="true" />
              GPX
            </a>

            <a
              href={kmlHref}
              download="localshelf_footprints.kml"
              title="导出标准 KML 2.2 文件（兼容 Google Earth）"
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-elevated hover:bg-elevated/80 border border-border-default hover:border-border-strong text-[11px] font-mono text-ink-primary transition-colors"
            >
              <Download className="w-3 h-3 text-warning" aria-hidden="true" />
              KML
            </a>
          </div>
        </div>
      }
      secondary={
        <div className="w-full flex flex-wrap items-center gap-2">
          <SearchInput
            value={searchText}
            loading={loading}
            onChange={onSearchTextChange}
            placeholder="搜索城市、湿地、国家、相机、鸟种..."
            className="flex-1 min-w-[190px]"
          />

          {(mapData?.cities || []).length > 0 && (
            <SelectField
              aria-label="按城市或湿地筛选"
              value={cityFilter}
              onChange={onCityFilterChange}
              placeholder="全部城市/湿地"
              className="max-w-[180px]"
              options={(mapData?.cities || []).map((c) => ({
                value: c.value,
                label: `${c.flag ? `${c.flag} ` : ''}${c.value} (${c.count})`,
              }))}
            />
          )}

          <SelectField
            aria-label="按拍摄年份筛选"
            value={yearFilter}
            onChange={onYearFilterChange}
            placeholder="全部年份"
            options={(mapData?.years || []).map((y) => ({
              value: y.value,
              label: `${y.value} (${y.count})`,
            }))}
          />

          {(mapData?.species || []).length > 0 && (
            <SelectField
              aria-label="按观测鸟种筛选"
              value={speciesFilter}
              onChange={onSpeciesFilterChange}
              placeholder="全部观测鸟种"
              className="max-w-[180px]"
              options={(mapData?.species || []).map((s) => ({
                value: s.scientificName,
                label: `${s.commonNameZH} (${s.count})`,
              }))}
            />
          )}

          <FilterPill
            active={favOnly}
            tone="danger"
            icon={<Heart className={`w-3.5 h-3.5 ${favOnly ? 'fill-current' : ''}`} aria-hidden="true" />}
            onClick={onToggleFavOnly}
          >
            仅收藏
          </FilterPill>

          <Badge tone="neutral" size="xs" mono className="ml-auto">
            {coordBadge} · Z{currentZoom}
          </Badge>
        </div>
      }
    />
  );
};
