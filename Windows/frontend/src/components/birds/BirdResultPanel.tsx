import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Bird,
  CheckCircle2,
  Eye,
  EyeOff,
  FileSearch,
  History,
  Layers,
  Sparkles,
  StickyNote,
  Trash2,
  Zap,
} from 'lucide-react';
import { apiGet, apiUrl, buildQuery, isAbortError } from '../../api';
import type {
  BirdAnalysisResult,
  BirdObservation,
  CropBox,
  PhotoLite,
  SimilarBirdHit,
  TaxonEntry,
} from '../../types';
import type { BirdInferenceMode } from './BirdPhotoPicker';
import { Badge, Button, EmptyState, Panel, ProtectionBadge, SearchInput } from '../ui';
import type { BadgeTone } from '../ui';

export interface ConfirmCandidateInput {
  scientificName: string;
  commonNameZH?: string | null;
  commonNameEN?: string | null;
  family?: string | null;
  familyZH?: string | null;
}

export interface BirdResultPanelProps {
  result: BirdAnalysisResult | null;
  mode: BirdInferenceMode;
  bypassGate: boolean;
  confirmedName: string | null;
  selectedPhotoMeta: PhotoLite | null;
  fieldNotes: string;
  applyToBurst: boolean;
  similarBirds: SimilarBirdHit[];
  observations: BirdObservation[];
  onFieldNotesChange: (value: string) => void;
  onApplyToBurstChange: (value: boolean) => void;
  onConfirm: (cand: ConfirmCandidateInput) => void;
  onDismissNotABird: () => void;
  onSelectDetection: (box: CropBox) => void;
  onInspectAsset: (assetId: string) => void;
  onDeleteObservation: (obsId: string) => void;
  onOpenLifeList: () => void;
}

const STATE_BADGE_TONE: Record<string, { tone: BadgeTone; solid: boolean }> = {
  SPECIES_CANDIDATE: { tone: 'bio', solid: true },
  GENUS_CANDIDATE: { tone: 'accent', solid: true },
  FAMILY_CANDIDATE: { tone: 'accent', solid: false },
  UNIDENTIFIED_BIRD: { tone: 'warning', solid: true },
  NO_BIRD_DETECTED: { tone: 'neutral', solid: false },
};

const TIER_BADGE_TONE: Record<string, BadgeTone> = {
  HIGH: 'bio',
  MODERATE: 'accent',
  AMBIGUOUS: 'warning',
  LOW: 'danger',
};

export const BirdResultPanel: React.FC<BirdResultPanelProps> = ({
  result,
  mode,
  bypassGate,
  confirmedName,
  selectedPhotoMeta,
  fieldNotes,
  applyToBurst,
  similarBirds,
  observations,
  onFieldNotesChange,
  onApplyToBurstChange,
  onConfirm,
  onDismissNotABird,
  onSelectDetection,
  onInspectAsset,
  onDeleteObservation,
  onOpenLifeList,
}) => {
  const [showManualPicker, setShowManualPicker] = useState(false);
  const [manualQuery, setManualQuery] = useState('');
  const [manualMatches, setManualMatches] = useState<TaxonEntry[]>([]);

  // Reset manual override drawer when switching analyzed asset
  useEffect(() => {
    setShowManualPicker(false);
  }, [result?.assetId]);

  // Debounced, abort-safe 325-species taxonomy search
  useEffect(() => {
    if (!showManualPicker) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      apiGet<TaxonEntry[]>(
        `/api/birds/taxonomy${buildQuery({ q: manualQuery, limit: 25 })}`,
        controller.signal
      )
        .then((list) => {
          if (!controller.signal.aborted) setManualMatches(list);
        })
        .catch((err) => {
          if (!isAbortError(err) && !controller.signal.aborted) setManualMatches([]);
        });
    }, 120);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [manualQuery, showManualPicker]);

  const noBird = result?.emittedState === 'NO_BIRD_DETECTED';
  const top = result?.candidates?.[0];
  const stateMeta = result
    ? STATE_BADGE_TONE[result.emittedState] || { tone: 'neutral' as BadgeTone, solid: false }
    : { tone: 'neutral' as BadgeTone, solid: false };

  return (
    <div className="space-y-4">
      {result && (
        <>
          {/* Primary Emitted Taxon Prediction & Curation Panel */}
          <Panel
            variant={noBird ? 'surface' : 'bio'}
            padding="lg"
            className="space-y-3.5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-1.5 flex-wrap">
                <Badge tone={stateMeta.tone} solid={stateMeta.solid}>
                  {result.emittedTaxonRank ? `${result.emittedTaxonRank}: ` : ''}
                  {result.emittedState}
                </Badge>

                {result.confidenceTier && result.confidenceTier !== 'NONE' && (
                  <Badge tone={TIER_BADGE_TONE[result.confidenceTier] || 'neutral'}>
                    {result.confidenceTier}
                  </Badge>
                )}

                <Badge tone="neutral" mono>
                  peak cos {(result.peakCosine ?? result.top1Cosine).toFixed(3)}
                </Badge>

                {result.personalPrototypeBoosted && (
                  <Badge
                    tone="warning"
                    icon={<Sparkles className="w-3 h-3" aria-hidden="true" />}
                  >
                    个人样本增益
                  </Badge>
                )}
              </div>

              {!noBird && (
                <div className="text-right shrink-0 tabular-nums">
                  <div className="text-2xl font-bold font-mono text-bio leading-none">
                    {(result.emittedConfidence * 100).toFixed(1)}%
                  </div>
                  <div className="text-[11px] text-ink-muted font-mono mt-1">
                    Margin {((result.marginTop1Top2 ?? 0) * 100).toFixed(1)}% · Logit{' '}
                    {result.rawTop1Logit.toFixed(1)}
                  </div>
                </div>
              )}
            </div>

            {noBird ? (
              <p className="text-xs text-ink-secondary leading-5">
                未检测到明显鸟类特征（Peak Cosine {(result.peakCosine ?? result.top1Cosine).toFixed(3)}）。
                如果画面中鸟类很小，请切换{' '}
                <span className="text-bio font-semibold">深度多鸟 14视图</span> 模式，或在左侧直接{' '}
                <span className="text-warning font-semibold">鼠标拖拽框选鸟类区域</span> 后点击“识别框选区域”。
              </p>
            ) : (
              <div>
                <h2 className="text-xl font-bold text-ink-primary flex items-center gap-2 flex-wrap select-text">
                  <span>{result.emittedCommonNameZH || result.emittedScientificName}</span>
                  {result.emittedScientificName && (
                    <span className="text-sm font-normal italic text-ink-secondary">
                      ({result.emittedScientificName})
                    </span>
                  )}
                  <ProtectionBadge
                    level={result.protectionLevel}
                    labelZH={result.protectionZH}
                  />
                </h2>

                <div className="text-xs text-ink-secondary mt-1.5 flex flex-wrap items-center gap-1.5 select-text">
                  {result.emittedCommonNameEN && <span>{result.emittedCommonNameEN}</span>}
                  {result.family && (
                    <Badge tone="accent">
                      {result.familyZH ? `${result.familyZH} (${result.family})` : result.family}
                    </Badge>
                  )}
                  {result.orderZH && (
                    <Badge tone="neutral">
                      {result.orderZH} ({result.order})
                    </Badge>
                  )}
                  {result.guildZH && (
                    <Badge tone="bio">生态型: {result.guildZH}</Badge>
                  )}
                </div>
              </div>
            )}

            {/* Multi-Bird Detections Strip (Deep Mode) */}
            {result.detections && result.detections.length > 1 && (
              <Panel variant="inset" padding="sm" className="space-y-2 border-bio-border">
                <div className="text-[11px] font-semibold text-bio flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    深度空间金字塔检测到同框多鸟 ({result.detections.length} 处 · 点击可直接单鸟聚焦或确认)
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {result.detections.map((d, i) => (
                    <div
                      key={`${d.scientificName}-${i}`}
                      className="p-2 rounded-lg bg-surface border border-border-subtle flex items-center justify-between gap-2 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectDetection(d.box)}
                        className="text-left min-w-0 flex-1 hover:text-bio transition-colors"
                      >
                        <div className="font-semibold text-ink-primary truncate tabular-nums">
                          #{i + 1} {d.commonNameZH}{' '}
                          <span className="text-bio font-mono">
                            {(d.confidence * 100).toFixed(0)}%
                          </span>
                        </div>
                        <div className="text-[11px] text-ink-muted italic truncate select-text">
                          {d.scientificName} · cos {d.peakCosine.toFixed(3)}
                        </div>
                      </button>
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => onConfirm(d)}
                      >
                        确认
                      </Button>
                    </div>
                  ))}
                </div>
              </Panel>
            )}

            {/* Burst Consensus Sharpness Keeper Strip */}
            {result.burstFrames && result.burstFrames.length > 1 && (
              <Panel variant="inset" padding="sm" className="space-y-2 border-accent-border">
                <div className="text-[11px] font-semibold text-accent flex items-center justify-between gap-2 tabular-nums">
                  <span className="flex items-center gap-1.5">
                    <Zap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    连拍多帧合焦联合评分 ({result.burstFrames.length} 帧 · 已自动锁定最佳合焦帧)
                  </span>
                  <span className="font-mono text-warning inline-flex items-center gap-1 shrink-0">
                    <Award className="w-3.5 h-3.5" aria-hidden="true" />
                    最佳帧 #{(result.bestKeeperIndex ?? 0) + 1}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {result.burstFrames.map((fr) => {
                    const isBest = fr.index === result.bestKeeperIndex;
                    return (
                      <button
                        key={fr.assetId || fr.index}
                        type="button"
                        onClick={() => fr.assetId && onInspectAsset(fr.assetId)}
                        className={`rounded-lg overflow-hidden border text-left transition-colors ${
                          isBest
                            ? 'border-warning ring-1 ring-warning/40 bg-warning-tint'
                            : 'border-border-subtle bg-surface hover:border-accent-border'
                        }`}
                      >
                        {fr.thumbUrl && (
                          <img
                            src={apiUrl(fr.thumbUrl)}
                            alt={fr.filename || ''}
                            className="w-full h-16 object-cover block"
                          />
                        )}
                        <div className="p-1.5 text-[11px] space-y-0.5 tabular-nums">
                          <div className="flex items-center justify-between font-semibold">
                            <span
                              className={`inline-flex items-center gap-1 ${
                                isBest ? 'text-warning' : 'text-ink-primary'
                              }`}
                            >
                              {isBest && <Award className="w-3 h-3" aria-hidden="true" />}
                              {isBest ? '最佳' : `帧 #${fr.index + 1}`}
                            </span>
                            <span className="font-mono text-accent">
                              锐度 {fr.sharpnessScore.toFixed(0)}
                            </span>
                          </div>
                          <div className="text-ink-muted truncate">
                            {fr.commonNameZH} {(fr.confidence * 100).toFixed(0)}%
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </Panel>
            )}

            {/* Geo-Temporal Migration Advisory */}
            {result.geoTemporalAdvisory && (
              <Panel
                variant={
                  result.geoTemporalAdvisory.rarity === 'unusual' ||
                  result.geoTemporalAdvisory.rarity === 'rare_protected'
                    ? 'warning'
                    : 'accent'
                }
                padding="sm"
                className="text-xs flex items-start gap-2"
              >
                <Sparkles className="w-4 h-4 shrink-0 mt-0.5 text-warning" aria-hidden="true" />
                <div className="leading-5 text-ink-primary">
                  <span className="font-semibold mr-1.5">
                    [{result.geoTemporalAdvisory.seasonality}]
                  </span>
                  <span>{result.geoTemporalAdvisory.message}</span>
                </div>
              </Panel>
            )}

            {/* Look-Alike Alert */}
            {result.lookAlikeAlert && (
              <Panel variant="warning" padding="sm" className="text-xs flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-warning shrink-0 mt-0.5" aria-hidden="true" />
                <span className="text-ink-primary leading-5">{result.lookAlikeAlert}</span>
              </Panel>
            )}

            {/* Curation & Confirmation Controls */}
            <div className="pt-3 border-t border-border-subtle space-y-2.5">
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={fieldNotes}
                  onChange={(e) => onFieldNotesChange(e.target.value)}
                  placeholder="添加观鸟笔记（如：雄鸟繁殖羽 / 湿地芦苇丛 / 鸣叫行为）..."
                  className="flex-1 h-8 px-3 rounded-lg bg-inset border border-border-default text-xs text-ink-primary placeholder:text-ink-muted select-text"
                />

                {selectedPhotoMeta?.burstGroupId && (
                  <label className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-inset border border-border-default text-[11px] text-accent cursor-pointer shrink-0 select-none">
                    <input
                      type="checkbox"
                      checked={applyToBurst}
                      onChange={(e) => onApplyToBurstChange(e.target.checked)}
                      className="rounded border-border-default bg-surface accent-sky-400"
                    />
                    <Layers className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="tabular-nums">
                      同步整组连拍 ({selectedPhotoMeta.burstCount || '多'}张)
                    </span>
                  </label>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-ink-muted">
                  {confirmedName ? (
                    <span className="text-bio font-semibold flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                      {confirmedName}
                    </span>
                  ) : (
                    <span>可确认 Top-1、点选下方候选，或从 325 种名录手动指定</span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    active={showManualPicker}
                    onClick={() => setShowManualPicker((v) => !v)}
                  >
                    325种手动校正
                  </Button>

                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={onDismissNotABird}
                    leftIcon={<EyeOff className="w-3.5 h-3.5" />}
                    title="标记此照片不含鸟类并移除自动记录"
                    className="hover:text-danger hover:bg-danger-tint"
                  >
                    非鸟类
                  </Button>

                  {!noBird && top && (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => onConfirm(top)}
                      leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
                    >
                      确认: {top.commonNameZH || top.scientificName}
                    </Button>
                  )}
                </div>
              </div>

              {/* Manual 325-Species Override Combobox */}
              {showManualPicker && (
                <Panel variant="inset" padding="sm" className="space-y-2 border-accent-border">
                  <SearchInput
                    autoFocus
                    value={manualQuery}
                    onChange={setManualQuery}
                    placeholder="搜索全部 325 种东亚鸟类（中文名 / 英文名 / 拉丁学名 / 科名）..."
                  />
                  <div className="max-h-44 overflow-y-auto divide-y divide-border-subtle">
                    {manualMatches.map((t) => (
                      <button
                        key={t.scientificName}
                        type="button"
                        onClick={() => {
                          onConfirm(t);
                          setShowManualPicker(false);
                        }}
                        className="w-full py-1.5 px-2 hover:bg-elevated flex items-center justify-between gap-2 text-xs text-left rounded-md transition-colors"
                      >
                        <span className="truncate">
                          <span className="text-ink-primary font-semibold">{t.commonNameZH}</span>{' '}
                          <span className="text-ink-muted italic">{t.scientificName}</span>{' '}
                          <span className="text-ink-subtle">· {t.commonNameEN}</span>
                        </span>
                        <Badge tone="accent" size="xs">
                          {t.familyZH}
                        </Badge>
                      </button>
                    ))}
                  </div>
                </Panel>
              )}
            </div>
          </Panel>

          {/* Top-K Species Confidence Distribution */}
          {(!noBird || bypassGate || mode === 'diagnostic') && result.candidates?.length > 0 && (
            <Panel
              padding="md"
              title={`Top-${result.candidates.length} 物种置信度分布`}
              icon={<FileSearch className="w-4 h-4 text-accent" />}
              headerRight={
                <span className="text-[11px] text-ink-muted font-mono tabular-nums">
                  属聚合 {((result.genusConfidence || 0) * 100).toFixed(0)}% · 科聚合{' '}
                  {((result.familyConfidence || 0) * 100).toFixed(0)}%
                </span>
              }
            >
              <div className="space-y-3">
                {result.candidates.map((cand, idx) => {
                  const pct = (cand.confidence * 100).toFixed(1);
                  return (
                    <div key={cand.scientificName} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs gap-2">
                        <div className="flex items-center gap-2 font-medium min-w-0 select-text">
                          <span className="w-4 text-ink-muted font-mono tabular-nums shrink-0">
                            {idx + 1}.
                          </span>
                          <span className="text-ink-primary font-semibold shrink-0">
                            {cand.commonNameZH}
                          </span>
                          <ProtectionBadge
                            level={cand.protectionLevel}
                            labelZH={cand.protectionZH}
                            compact
                          />
                          <span className="text-ink-muted italic font-normal truncate">
                            {cand.scientificName}
                          </span>
                          <span className="hidden sm:inline text-ink-subtle text-[11px] truncate">
                            · {cand.commonNameEN}
                          </span>
                          <Badge tone="neutral" size="xs">
                            {cand.familyZH}
                          </Badge>
                        </div>

                        <div className="font-mono tabular-nums text-ink-secondary flex items-center gap-2 shrink-0">
                          {cand.cosine != null && (
                            <span className="text-[11px] text-ink-muted">
                              cos {cand.cosine.toFixed(3)}
                            </span>
                          )}
                          <span className="font-semibold text-ink-primary w-12 text-right">
                            {pct}%
                          </span>
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={() => onConfirm(cand)}
                          >
                            确认
                          </Button>
                        </div>
                      </div>

                      <div className="w-full h-1.5 bg-inset rounded-full overflow-hidden border border-border-subtle">
                        <div
                          className={`h-full rounded-full transition-[width] duration-300 ${
                            idx === 0 ? 'bg-bio' : 'bg-accent/70'
                          }`}
                          style={{ width: `${Math.max(Number(pct), 1)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </Panel>
          )}

          {/* 768D Embedding Similar Birds Search Strip */}
          {similarBirds.length > 0 && (
            <Panel
              padding="md"
              title="相似羽色以图搜鸟 (Visual Similarity · 768D 向量检索)"
              icon={<Sparkles className="w-4 h-4 text-warning" />}
              headerRight={
                <span className="text-[11px] text-ink-muted">点击卡片跳转复核</span>
              }
            >
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {similarBirds.map((sb) => (
                  <button
                    key={sb.assetId}
                    type="button"
                    onClick={() => onInspectAsset(sb.assetId)}
                    className="rounded-lg overflow-hidden bg-inset border border-border-subtle hover:border-accent-border text-left transition-colors group"
                  >
                    <div className="relative h-20 bg-black overflow-hidden">
                      {sb.thumbUrl ? (
                        <img
                          src={apiUrl(sb.thumbUrl)}
                          alt={sb.commonNameZH}
                          loading="lazy"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <Bird className="w-5 h-5 text-ink-subtle" aria-hidden="true" />
                        </div>
                      )}
                      <span className="absolute top-1 right-1 px-1.5 py-0.5 rounded bg-canvas/90 border border-border-subtle text-warning text-[11px] leading-none font-mono font-semibold tabular-nums">
                        {(sb.similarity * 100).toFixed(0)}%
                      </span>
                    </div>
                    <div className="p-2 text-[11px]">
                      <div className="font-semibold text-ink-primary truncate">
                        {sb.commonNameZH || sb.filename}
                      </div>
                      <div className="text-ink-muted truncate mt-0.5">
                        {sb.familyZH || sb.filename}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </Panel>
          )}
        </>
      )}

      {/* Recent Saved Observations Panel */}
      <Panel
        padding="md"
        title={`最近观测记录 (${observations.length})`}
        icon={<History className="w-4 h-4 text-accent" />}
        headerRight={
          <Button variant="ghost" size="xs" onClick={onOpenLifeList} className="text-bio hover:text-bio">
            查看完整观鸟名录 &rarr;
          </Button>
        }
      >
        {observations.length === 0 ? (
          <EmptyState
            compact
            icon={<Bird className="w-4 h-4" />}
            title="暂无观测记录"
            description="点击上方图库照片或启动全库批量扫描，系统将自动归档识别到的东亚鸟种。"
          />
        ) : (
          <div className="divide-y divide-border-subtle max-h-64 overflow-y-auto pr-1">
            {observations.slice(0, 15).map((o) => (
              <div key={o.id} className="py-2 flex items-center gap-3 text-xs group">
                <button
                  type="button"
                  onClick={() => onInspectAsset(o.assetId)}
                  className="shrink-0 rounded-md overflow-hidden border border-border-subtle hover:border-bio transition-colors"
                  title="在工坊中检视此照片"
                >
                  {o.thumbUrl ? (
                    <img
                      src={apiUrl(o.thumbUrl)}
                      alt={o.commonNameZH || o.scientificName}
                      className="w-12 h-9 object-cover block"
                    />
                  ) : (
                    <div className="w-12 h-9 bg-elevated flex items-center justify-center">
                      <Bird className="w-4 h-4 text-ink-subtle" aria-hidden="true" />
                    </div>
                  )}
                </button>

                <div className="min-w-0 flex-1 select-text">
                  <button
                    type="button"
                    onClick={() => onInspectAsset(o.assetId)}
                    className="text-left text-ink-primary hover:text-accent font-semibold truncate block max-w-full transition-colors"
                  >
                    {o.commonNameZH || o.commonNameEN || o.scientificName}{' '}
                    <span className="italic font-normal text-ink-muted">{o.scientificName}</span>
                  </button>
                  <div className="text-[11px] text-ink-muted truncate flex items-center gap-1.5 tabular-nums mt-0.5">
                    <span>
                      {o.familyZH ? `${o.familyZH} · ` : ''}
                      {new Date(o.observationDate * 1000).toLocaleString()}
                    </span>
                    {o.notes && (
                      <span className="inline-flex items-center gap-1 text-ink-secondary truncate">
                        <StickyNote className="w-3 h-3 text-accent shrink-0" aria-hidden="true" />
                        <span className="truncate">{o.notes}</span>
                      </span>
                    )}
                  </div>
                </div>

                <Badge
                  tone={o.confirmed ? 'bio' : 'neutral'}
                  mono={!o.confirmed}
                  icon={o.confirmed ? <CheckCircle2 className="w-3 h-3" aria-hidden="true" /> : undefined}
                >
                  {o.confirmed ? '已确认' : `${(o.confidence * 100).toFixed(0)}%`}
                </Badge>

                <button
                  type="button"
                  onClick={() => onDeleteObservation(o.id)}
                  aria-label="删除此观测记录"
                  title="删除此记录"
                  className="p-1.5 rounded-md text-ink-muted hover:text-danger hover:bg-danger-tint opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-all"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
};
