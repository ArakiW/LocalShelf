import React, { useEffect, useState } from 'react';
import {
  Award,
  Bird,
  BookOpen,
  CheckCircle2,
  Download,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { API_BASE, apiGet, apiUrl, buildQuery, isAbortError } from '../../api';
import type { BirdChecklistData, BirdObservation, TaxonEntry } from '../../types';
import {
  Badge,
  Button,
  EmptyState,
  KpiCard,
  Panel,
  ProtectionBadge,
  SearchInput,
  SegmentedControl,
} from '../ui';

export interface BirdLifeListTabProps {
  checklist: BirdChecklistData | null;
  observations: BirdObservation[];
  obsFilterSpecies: string;
  obsSearch: string;
  obsConfirmedOnly: boolean;
  onFilterSpeciesChange: (species: string) => void;
  onObsSearchChange: (q: string) => void;
  onObsConfirmedOnlyChange: (value: boolean) => void;
  onInspectAsset: (assetId: string) => void;
  onDeleteObservation: (obsId: string) => void;
  onGoToWorkbench: () => void;
}

const PROTECTION_OPTIONS = [
  { value: '', label: '全部' },
  { value: 'CN-I', label: '国家一级' },
  { value: 'CN-II', label: '国家二级' },
] as const;

export const BirdLifeListTab: React.FC<BirdLifeListTabProps> = ({
  checklist,
  observations,
  obsFilterSpecies,
  obsSearch,
  obsConfirmedOnly,
  onFilterSpeciesChange,
  onObsSearchChange,
  onObsConfirmedOnlyChange,
  onInspectAsset,
  onDeleteObservation,
  onGoToWorkbench,
}) => {
  const [showAtlas, setShowAtlas] = useState(false);
  const [atlasQuery, setAtlasQuery] = useState('');
  const [atlasProtection, setAtlasProtection] = useState<'' | 'CN-I' | 'CN-II'>('');
  const [atlasSpecies, setAtlasSpecies] = useState<TaxonEntry[]>([]);

  useEffect(() => {
    if (!showAtlas) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      apiGet<TaxonEntry[]>(
        `/api/birds/taxonomy${buildQuery({ q: atlasQuery, protection: atlasProtection, limit: 325 })}`,
        controller.signal
      )
        .then((list) => {
          if (!controller.signal.aborted) setAtlasSpecies(list);
        })
        .catch((err) => {
          if (!isAbortError(err) && !controller.signal.aborted) setAtlasSpecies([]);
        });
    }, 120);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [atlasQuery, atlasProtection, showAtlas]);

  const observedSpeciesSet = new Set((checklist?.species || []).map((s) => s.scientificName));

  return (
    <div className="space-y-4">
      {/* KPI Cards + Standard Checklist Exports */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
        <KpiCard
          label="已点亮鸟种 (Life List)"
          value={checklist?.uniqueSpecies ?? 0}
          suffix="/ 325"
          tone="bio"
          icon={<Award className="w-4 h-4 text-bio" />}
        />
        <KpiCard
          label="涵盖鸟科 (Families)"
          value={checklist?.uniqueFamilies ?? 0}
          suffix="/ 56"
          tone="accent"
        />
        <KpiCard
          label="总观测记录"
          value={checklist?.totalObservations ?? 0}
          tone="neutral"
        />
        <KpiCard
          label="人工复核确认"
          value={checklist?.confirmedObservations ?? 0}
          tone="warning"
        />

        {/* Export & 325-Species Reference Field Guide Controls */}
        <Panel padding="sm" className="flex flex-col justify-center gap-1.5 col-span-2 lg:col-span-1">
          <div className="flex gap-1.5">
            <a
              href={`${API_BASE}/api/birds/export?format=birdreport`}
              download="localshelf_birdreport_cn.csv"
              title="中国观鸟记录中心 (birdreport.cn) 标准中文地理表格 CSV"
              className="flex-1 h-7 px-2 rounded-lg bg-bio hover:bg-bio-hover text-bio-ink font-semibold text-[11px] inline-flex items-center justify-center gap-1 transition-colors whitespace-nowrap"
            >
              <Download className="w-3 h-3 shrink-0" aria-hidden="true" />
              中国观鸟中心
            </a>
            <a
              href={`${API_BASE}/api/birds/export?format=ebird`}
              download="localshelf_ebird_checklist.csv"
              title="标准 19 列 eBird Record Format CSV，可直接上传 eBird.org"
              className="flex-1 h-7 px-2 rounded-lg bg-accent hover:bg-accent-hover text-accent-ink font-semibold text-[11px] inline-flex items-center justify-center gap-1 transition-colors whitespace-nowrap"
            >
              <Download className="w-3 h-3 shrink-0" aria-hidden="true" />
              eBird CSV
            </a>
          </div>

          <div className="flex gap-1.5">
            <a
              href={`${API_BASE}/api/birds/export?format=csv`}
              download="localshelf_bird_observations.csv"
              className="flex-1 h-7 px-2 rounded-lg bg-elevated hover:bg-elevated/80 border border-border-subtle text-ink-secondary hover:text-ink-primary text-[11px] inline-flex items-center justify-center transition-colors"
            >
              Excel CSV
            </a>
            <a
              href={`${API_BASE}/api/birds/export?format=json`}
              download="localshelf_bird_observations.json"
              className="h-7 px-2 rounded-lg bg-elevated hover:bg-elevated/80 border border-border-subtle text-ink-secondary hover:text-ink-primary text-[11px] inline-flex items-center justify-center transition-colors font-mono"
            >
              JSON
            </a>
            <Button
              variant="outline"
              size="xs"
              active={showAtlas}
              onClick={() => setShowAtlas((v) => !v)}
              leftIcon={<BookOpen className="w-3 h-3" />}
              className="flex-1"
            >
              325图鉴
            </Button>
          </div>
        </Panel>
      </div>

      {/* 325-Species Reference Field Guide Drawer */}
      {showAtlas && (
        <Panel
          padding="md"
          className="border-accent-border space-y-3"
          title={`内置东亚 325 种鸟类标准分类与保护名录 (${atlasSpecies.length} 种)`}
          icon={<BookOpen className="w-4 h-4 text-accent" />}
          headerRight={
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl<'' | 'CN-I' | 'CN-II'>
                size="xs"
                value={atlasProtection}
                onChange={setAtlasProtection}
                options={PROTECTION_OPTIONS}
                ariaLabel="按国家保护级别筛选图鉴"
              />
              <SearchInput
                value={atlasQuery}
                onChange={setAtlasQuery}
                placeholder="过滤中文 / 英文 / 拉丁 / 科 / 生态..."
                className="w-56"
              />
              <Button
                variant="ghost"
                size="xs"
                iconOnly
                aria-label="收起图鉴"
                onClick={() => setShowAtlas(false)}
                leftIcon={<X className="w-4 h-4" />}
              />
            </div>
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-72 overflow-y-auto pr-1">
            {atlasSpecies.map((sp) => {
              const seen = observedSpeciesSet.has(sp.scientificName);
              return (
                <div
                  key={sp.scientificName}
                  className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                    seen
                      ? 'bg-bio-tint border-bio-border'
                      : 'bg-inset border-border-subtle'
                  }`}
                >
                  <div className="min-w-0 select-text">
                    <div className="font-semibold text-ink-primary truncate flex items-center gap-1.5">
                      {seen && (
                        <Star className="w-3 h-3 text-bio fill-bio shrink-0" aria-label="已观测" />
                      )}
                      <span className="truncate">{sp.commonNameZH}</span>
                      <ProtectionBadge
                        level={sp.protectionLevel}
                        compact
                      />
                    </div>
                    <div className="text-[11px] text-ink-muted italic truncate mt-0.5">
                      {sp.scientificName} · {sp.guildZH || sp.commonNameEN}
                    </div>
                  </div>
                  <Badge tone="neutral" size="xs">
                    {sp.familyZH}
                  </Badge>
                </div>
              );
            })}
          </div>
        </Panel>
      )}

      {/* Main Life List Grid + Family Breakdown + Sightings Log */}
      {checklist && checklist.species.length > 0 ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Observed Species Cards */}
          <div className="lg:col-span-8 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-ink-primary">
                已观测鸟种图鉴 ({checklist.species.length})
              </h2>
              {obsFilterSpecies && (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => onFilterSpeciesChange('')}
                  rightIcon={<X className="w-3 h-3" />}
                  className="text-accent"
                >
                  清除鸟种筛选 ({obsFilterSpecies})
                </Button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
              {checklist.species.map((sp) => {
                const active = obsFilterSpecies === sp.scientificName;
                return (
                  <button
                    key={sp.scientificName}
                    type="button"
                    onClick={() => onFilterSpeciesChange(active ? '' : sp.scientificName)}
                    className={`p-3 rounded-xl border text-left transition-colors duration-150 ease-studio flex items-center gap-3 ${
                      active
                        ? 'bg-bio-tint border-bio-border'
                        : 'bg-surface border-border-subtle hover:border-border-strong'
                    }`}
                  >
                    {sp.thumbUrl ? (
                      <img
                        src={apiUrl(sp.thumbUrl)}
                        alt={sp.commonNameZH}
                        loading="lazy"
                        className="w-16 h-16 rounded-lg object-cover shrink-0 border border-border-subtle"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-lg bg-elevated flex items-center justify-center shrink-0">
                        <Bird className="w-6 h-6 text-ink-subtle" aria-hidden="true" />
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-semibold text-ink-primary flex items-center gap-1.5 min-w-0">
                        <span className="truncate">{sp.commonNameZH}</span>
                        <ProtectionBadge level={sp.protectionLevel} compact />
                      </div>
                      <div className="text-[11px] italic text-ink-muted truncate select-text">
                        {sp.scientificName}
                      </div>
                      <div className="text-[11px] text-ink-muted truncate">
                        {sp.guildZH ? `${sp.guildZH} · ` : ''}
                        {sp.commonNameEN}
                      </div>
                      <div className="mt-1.5 flex items-center gap-1.5 text-[11px] tabular-nums">
                        <Badge tone="accent" size="xs">
                          {sp.familyZH}
                        </Badge>
                        <span className="font-mono text-bio font-semibold">{sp.count} 次</span>
                        {sp.confirmedCount > 0 && (
                          <span className="text-bio inline-flex items-center gap-0.5 font-mono">
                            <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                            {sp.confirmedCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right: Family Breakdown + Filtered Sightings */}
          <div className="lg:col-span-4 space-y-4">
            <Panel padding="md" title="科属分布 (Family Breakdown)">
              <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
                {checklist.families.map((f) => {
                  const maxS = checklist.families[0]?.sightings || 1;
                  return (
                    <div key={f.family} className="space-y-1 text-xs tabular-nums">
                      <div className="flex justify-between gap-2">
                        <span className="text-ink-primary font-medium truncate">
                          {f.familyZH}{' '}
                          <span className="text-ink-muted text-[11px]">{f.family}</span>
                        </span>
                        <span className="font-mono text-ink-muted shrink-0">
                          {f.speciesCount}种 · {f.sightings}次
                        </span>
                      </div>
                      <div className="h-1.5 bg-inset rounded-full overflow-hidden">
                        <div
                          className="h-full bg-bio rounded-full"
                          style={{ width: `${(f.sightings / maxS) * 100}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </Panel>

            <Panel
              padding="md"
              title={`观测明细 (${observations.length})`}
              headerRight={
                <label className="text-[11px] text-ink-secondary inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={obsConfirmedOnly}
                    onChange={(e) => onObsConfirmedOnlyChange(e.target.checked)}
                    className="rounded border-border-default bg-inset accent-emerald-400"
                  />
                  仅已确认
                </label>
              }
              className="space-y-3"
            >
              <SearchInput
                value={obsSearch}
                onChange={onObsSearchChange}
                placeholder="过滤鸟种 / 笔记 / 文件名..."
              />

              <div className="divide-y divide-border-subtle max-h-80 overflow-y-auto pr-1">
                {observations.map((o) => (
                  <div key={o.id} className="py-2 flex items-center gap-2.5 text-xs">
                    {o.thumbUrl && (
                      <button
                        type="button"
                        onClick={() => onInspectAsset(o.assetId)}
                        className="shrink-0 rounded overflow-hidden border border-border-subtle hover:border-bio transition-colors"
                      >
                        <img
                          src={apiUrl(o.thumbUrl)}
                          alt={o.commonNameZH || o.scientificName}
                          className="w-10 h-8 object-cover block"
                        />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onInspectAsset(o.assetId)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="text-ink-primary hover:text-accent font-semibold truncate transition-colors">
                        {o.commonNameZH || o.scientificName}
                      </div>
                      <div className="text-[11px] text-ink-muted truncate select-text">
                        {o.filename || o.scientificName}
                        {o.notes ? ` · ${o.notes}` : ''}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteObservation(o.id)}
                      aria-label="删除此观测明细"
                      title="删除此记录"
                      className="p-1 rounded-md text-ink-muted hover:text-danger hover:bg-danger-tint transition-colors shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </Panel>
          </div>
        </div>
      ) : (
        <EmptyState
          icon={<Bird className="w-5 h-5" />}
          title="观鸟名录尚未点亮任何鸟种"
          description="前往“识别工坊”分析单张照片，或在“全库批量扫描”中一键识别整个摄影库。"
          action={
            <Button variant="bio" size="sm" onClick={onGoToWorkbench}>
              前往识别工坊
            </Button>
          }
        />
      )}
    </div>
  );
};
