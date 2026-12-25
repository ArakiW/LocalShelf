import React from 'react';
import { Bird, Focus, Heart, Layers, MapPin, Zap } from 'lucide-react';
import { FilterPill, SearchInput, SelectField, Toolbar } from '../ui';
import type { Facets } from '../../types';

export interface PhotoFiltersState {
  q: string;
  folder: string;
  camera: string;
  lens: string;
  year: string;
  cityZH: string;
  species: string;
  hasRaw: boolean;
  hasBird: boolean;
  telephoto200: boolean;
  hasGps: boolean;
  favorite: boolean;
  burstOnly: boolean;
}

export interface PhotoFilterToolbarProps {
  filters: PhotoFiltersState;
  facets: Facets;
  loading?: boolean;
  onPatch: (patch: Partial<PhotoFiltersState>) => void;
}

export const PhotoFilterToolbar: React.FC<PhotoFilterToolbarProps> = ({
  filters,
  facets,
  loading = false,
  onPatch,
}) => {
  return (
    <Toolbar
      primary={
        <>
          <SearchInput
            value={filters.q}
            loading={loading}
            onChange={(q) => onPatch({ q })}
            placeholder="搜索文件名、相机、镜头、鸟种、标签、笔记..."
            className="flex-1 min-w-[210px]"
          />

          <SelectField
            aria-label="按文件夹筛选"
            value={filters.folder}
            onChange={(folder) => onPatch({ folder })}
            placeholder="全部文件夹"
            className="max-w-[180px]"
            options={(facets.photoFolders || []).map((f) => ({
              value: f.value,
              label: `${f.value} (${f.count})`,
            }))}
          />

          <SelectField
            aria-label="按机身筛选"
            value={filters.camera}
            onChange={(camera) => onPatch({ camera })}
            placeholder="全部机身"
            className="max-w-[180px]"
            options={(facets.cameras || []).map((c) => ({
              value: c.value,
              label: `${c.value} (${c.count})`,
            }))}
          />

          <SelectField
            aria-label="按镜头筛选"
            value={filters.lens}
            onChange={(lens) => onPatch({ lens })}
            placeholder="全部镜头"
            className="max-w-[200px]"
            options={(facets.lenses || []).map((l) => ({
              value: l.value,
              label: `${l.value} (${l.count})`,
            }))}
          />

          {(facets.photoCities || []).length > 0 && (
            <SelectField
              aria-label="按城市地点筛选"
              value={filters.cityZH}
              onChange={(cityZH) => onPatch({ cityZH })}
              placeholder="全部城市/地点"
              className="max-w-[170px]"
              options={(facets.photoCities || []).map((c) => ({
                value: c.value,
                label: `${c.value} (${c.count})`,
              }))}
            />
          )}

          <SelectField
            aria-label="按年份筛选"
            value={filters.year}
            onChange={(year) => onPatch({ year })}
            placeholder="全部年份"
            options={(facets.photoYears || []).map((y) => ({
              value: y.value,
              label: `${y.value} (${y.count})`,
            }))}
          />

          {(facets.birdSpecies || []).length > 0 && (
            <SelectField
              aria-label="按鸟种筛选"
              value={filters.species}
              onChange={(species) => onPatch({ species })}
              placeholder="全部鸟种"
              className="max-w-[180px]"
              options={(facets.birdSpecies || []).map((s) => ({
                value: s.scientificName,
                label: `${s.commonNameZH} (${s.count})`,
              }))}
            />
          )}
        </>
      }
      secondary={
        <div className="flex flex-wrap items-center gap-1.5">
          <FilterPill
            active={filters.hasRaw}
            icon={<Layers className="w-3.5 h-3.5" aria-hidden="true" />}
            onClick={() => onPatch({ hasRaw: !filters.hasRaw })}
          >
            仅 RAW+JPEG
          </FilterPill>

          <FilterPill
            active={filters.hasBird}
            tone="bio"
            icon={<Bird className="w-3.5 h-3.5" aria-hidden="true" />}
            onClick={() => onPatch({ hasBird: !filters.hasBird })}
          >
            仅含鸟类
          </FilterPill>

          <FilterPill
            active={filters.telephoto200}
            icon={<Focus className="w-3.5 h-3.5" aria-hidden="true" />}
            count={facets.telephoto200Count ? facets.telephoto200Count.toLocaleString() : undefined}
            onClick={() => onPatch({ telephoto200: !filters.telephoto200 })}
          >
            长焦 ≥200mm
          </FilterPill>

          <FilterPill
            active={filters.hasGps}
            icon={<MapPin className="w-3.5 h-3.5" aria-hidden="true" />}
            onClick={() => onPatch({ hasGps: !filters.hasGps })}
          >
            含 GPS 定位
          </FilterPill>

          <FilterPill
            active={filters.favorite}
            tone="danger"
            icon={
              <Heart
                className={`w-3.5 h-3.5 ${filters.favorite ? 'fill-current' : ''}`}
                aria-hidden="true"
              />
            }
            onClick={() => onPatch({ favorite: !filters.favorite })}
          >
            仅收藏
          </FilterPill>

          <FilterPill
            active={filters.burstOnly}
            icon={<Zap className="w-3.5 h-3.5" aria-hidden="true" />}
            onClick={() => onPatch({ burstOnly: !filters.burstOnly })}
          >
            连拍组
          </FilterPill>
        </div>
      }
    />
  );
};
