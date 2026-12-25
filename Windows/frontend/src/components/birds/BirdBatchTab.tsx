import React, { useEffect, useState } from 'react';
import { Bird, Camera, Crosshair, Focus, Play, RefreshCw, Sparkles, Square } from 'lucide-react';
import { apiGet, apiUrl, buildQuery, isAbortError } from '../../api';
import type { BirdBatchPreview, BirdBatchStatus, EngineStatus, Facets } from '../../types';
import { Button, FilterPill, Panel, SelectField } from '../ui';

export interface BirdBatchTabProps {
  batch: BirdBatchStatus | null;
  facets: Facets;
  engineStatus: EngineStatus;
  onRunBatch: (body: Record<string, unknown>) => void;
  onInspectAsset: (assetId: string) => void;
}

export const BirdBatchTab: React.FC<BirdBatchTabProps> = ({
  batch,
  facets,
  engineStatus,
  onRunBatch,
  onInspectAsset,
}) => {
  const [batchMode, setBatchMode] = useState<'fast' | 'smart'>('fast');
  const [scopeRoot, setScopeRoot] = useState('');
  const [scopeFolder, setScopeFolder] = useState('');
  const [minFocal, setMinFocal] = useState<number>(0);
  const [camera, setCamera] = useState('');
  const [lens, setLens] = useState('');
  const [year, setYear] = useState('');
  const [preview, setPreview] = useState<BirdBatchPreview | null>(null);

  const telephoto200Count = facets.telephoto200Count || 0;

  useEffect(() => {
    const controller = new AbortController();
    const qs = buildQuery({
      rootId: scopeRoot || undefined,
      folder: scopeFolder || undefined,
      camera: camera || undefined,
      lens: lens || undefined,
      year: year || undefined,
      minFocalLength: minFocal > 0 ? minFocal : undefined,
    });
    apiGet<BirdBatchPreview>(`/api/birds/batch/preview${qs}`, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setPreview(res);
      })
      .catch((err) => {
        if (!isAbortError(err) && !controller.signal.aborted) setPreview(null);
      });

    return () => controller.abort();
  }, [scopeRoot, scopeFolder, camera, lens, year, minFocal, batch?.state]);

  const buildPayload = (reanalyze: boolean) => ({
    ...(reanalyze ? { reanalyze: true } : {}),
    mode: batchMode,
    rootId: scopeRoot || undefined,
    folder: scopeFolder || undefined,
    camera: camera || undefined,
    lens: lens || undefined,
    year: year || undefined,
    minFocalLength: minFocal > 0 ? minFocal : undefined,
  });

  const isRunning = batch?.state === 'running';
  const progressPct = batch?.total ? Math.min(100, (batch.done / batch.total) * 100) : 100;

  return (
    <div className="space-y-4">
      <Panel variant="bio" padding="lg" className="space-y-4">
        {/* Header & Primary Batch Actions */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-ink-primary flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-bio shrink-0" aria-hidden="true" />
              GPU 批量自动寻鸟与分类归档
            </h2>
            <p className="text-xs text-ink-secondary mt-1 leading-5">
              极速模式使用 DirectML 8 图并行批处理 + 多线程预解码，速度提升 3–5 倍；智能模式启用显著性与多尺度平铺定位远景小鸟。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isRunning ? (
              <Button
                variant="danger"
                size="md"
                onClick={() => onRunBatch({ action: 'cancel' })}
                leftIcon={<Square className="w-3.5 h-3.5 fill-current" />}
              >
                停止扫描
              </Button>
            ) : (
              <>
                <Button
                  variant="bio"
                  size="md"
                  disabled={!!engineStatus?.classifierError || preview?.matchingCount === 0}
                  onClick={() => onRunBatch(buildPayload(false))}
                  leftIcon={<Play className="w-3.5 h-3.5 fill-current" />}
                >
                  扫描未识别照片
                  {preview ? ` (${preview.matchingCount.toLocaleString()})` : ''}
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  disabled={!!engineStatus?.classifierError}
                  onClick={() => onRunBatch(buildPayload(true))}
                  leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                >
                  全部重新识别
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Smart Telephoto Focal-Length Presets + Live Match Counter */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-bio-border text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-bio mr-1">
              焦距智能预筛 (跳过手机/广角):
            </span>
            <FilterPill
              tone="bio"
              active={minFocal === 0}
              onClick={() => setMinFocal(0)}
            >
              全部焦距
            </FilterPill>
            <FilterPill
              tone="bio"
              active={minFocal === 100}
              icon={<Camera className="w-3 h-3" />}
              onClick={() => setMinFocal(100)}
            >
              &ge;100mm 中长焦
            </FilterPill>
            <FilterPill
              tone="bio"
              active={minFocal === 200}
              icon={<Focus className="w-3 h-3" />}
              count={telephoto200Count > 0 ? telephoto200Count.toLocaleString() : undefined}
              onClick={() => setMinFocal(200)}
            >
              &ge;200mm 打鸟主力
            </FilterPill>
            <FilterPill
              tone="bio"
              active={minFocal === 400}
              icon={<Crosshair className="w-3 h-3" />}
              onClick={() => setMinFocal(400)}
            >
              &ge;400mm 超长焦
            </FilterPill>
          </div>

          {preview && (
            <div className="px-3 py-1 rounded-lg bg-inset border border-bio-border text-[11px] font-mono tabular-nums text-ink-secondary">
              已锁定 <span className="text-bio font-semibold">{preview.matchingCount.toLocaleString()}</span> 张待扫
              {(preview.alreadyAnalyzedCount ?? 0) > 0 && (
                <>
                  {' '}· 断点续扫跳过{' '}
                  <span className="text-warning font-semibold">
                    {preview.alreadyAnalyzedCount?.toLocaleString()}
                  </span>{' '}
                  张已识
                </>
              )}{' '}
              · 过滤跳过{' '}
              <span className="text-accent font-semibold">{preview.skippedCount.toLocaleString()}</span> 张
            </div>
          )}
        </div>

        {/* Scope & Mode Options Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <div className="space-y-1">
            <label className="text-[11px] text-ink-secondary font-medium block">识别模式</label>
            <SelectField
              value={batchMode}
              onChange={(v) => setBatchMode(v as 'fast' | 'smart')}
              options={[
                { value: 'fast', label: 'Fast GPU Batch (极速双视图 8x 批处理，推荐大库)' },
                { value: 'smart', label: 'Smart Multi-Crop (智能显著性+小鸟平铺，精度最高)' },
              ]}
              className="w-full"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-ink-secondary font-medium block">媒体库根目录范围</label>
            <SelectField
              value={scopeRoot}
              onChange={setScopeRoot}
              placeholder="全部已挂载目录"
              options={(facets.roots || []).map((r) => ({ value: r.id, label: r.path }))}
              className="w-full"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-ink-secondary font-medium block">指定子文件夹（可选）</label>
            <SelectField
              value={scopeFolder}
              onChange={setScopeFolder}
              placeholder="不限文件夹"
              options={(facets.photoFolders || []).map((f) => ({
                value: f.value,
                label: `${f.value} (${f.count})`,
              }))}
              className="w-full"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-ink-secondary font-medium block">按机身筛选（可选）</label>
            <SelectField
              value={camera}
              onChange={setCamera}
              placeholder="全部相机机身"
              options={(facets.cameras || []).map((c) => ({
                value: c.value,
                label: `${c.value} (${c.count})`,
              }))}
              className="w-full"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-ink-secondary font-medium block">按镜头筛选（可选）</label>
            <SelectField
              value={lens}
              onChange={setLens}
              placeholder="全部摄影镜头"
              options={(facets.lenses || []).map((l) => ({
                value: l.value,
                label: `${l.value} (${l.count})`,
              }))}
              className="w-full"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-ink-secondary font-medium block">按年份筛选（可选）</label>
            <SelectField
              value={year}
              onChange={setYear}
              placeholder="全部拍摄年份"
              options={(facets.photoYears || []).map((y) => ({
                value: y.value,
                label: `${y.value} (${y.count})`,
              }))}
              className="w-full"
            />
          </div>
        </div>

        {/* Live Progress Readout */}
        {batch && batch.state !== 'idle' && (
          <div className="space-y-2 pt-2">
            <div className="h-2 w-full bg-inset rounded-full overflow-hidden border border-border-subtle">
              <div
                className="h-full bg-bio transition-[width] duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <div className="flex flex-wrap justify-between gap-2 text-xs font-mono tabular-nums text-ink-secondary">
              <span>
                {batch.state === 'running'
                  ? '扫描中'
                  : batch.state === 'cancelled'
                    ? '已停止'
                    : '已完成'}
                : {batch.done.toLocaleString()} / {batch.total.toLocaleString()} 张
                {batch.photosPerSec ? ` · ${batch.photosPerSec} 张/秒` : ''}
                {batch.etaSeconds
                  ? ` · 预计剩余 ${Math.floor(batch.etaSeconds / 60)}m ${batch.etaSeconds % 60}s`
                  : ''}
              </span>
              <span>
                <span className="text-bio font-semibold">{batch.birds.toLocaleString()} 鸟类</span> ·{' '}
                {batch.noBird.toLocaleString()} 非鸟跳过 · {batch.errors.toLocaleString()} 无法解码
              </span>
            </div>
            {batch.current && (
              <div className="text-[11px] text-ink-muted truncate font-mono select-text">
                正在分析: {batch.current}
              </div>
            )}
          </div>
        )}
      </Panel>

      {/* Live Discovered Birds Feed */}
      {batch?.recentFinds && batch.recentFinds.length > 0 && (
        <Panel
          padding="md"
          title={`最新发现的鸟类 (${batch.recentFinds.length})`}
          icon={<Bird className="w-4 h-4 text-bio" />}
        >
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {batch.recentFinds.map((f) => (
              <button
                key={f.assetId}
                type="button"
                onClick={() => onInspectAsset(f.assetId)}
                className="rounded-lg overflow-hidden bg-inset border border-border-subtle hover:border-bio text-left transition-colors group"
              >
                <img
                  src={apiUrl(f.thumbUrl)}
                  alt={f.commonNameZH}
                  loading="lazy"
                  className="w-full h-24 object-cover block group-hover:scale-105 transition-transform duration-200"
                />
                <div className="p-2 text-xs">
                  <div className="font-semibold text-bio truncate">{f.commonNameZH}</div>
                  <div className="text-[11px] text-ink-muted font-mono tabular-nums truncate mt-0.5">
                    {(f.confidence * 100).toFixed(0)}% · {f.filename}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </Panel>
      )}
    </div>
  );
};
