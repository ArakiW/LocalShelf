import React, { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Bird,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Focus,
  FolderOpen,
  FolderPlus,
  Heart,
  Info,
  Layers,
  MapPin,
  Plus,
  Star,
  Tag,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  apiGet,
  apiUrl,
  buildQuery,
  formatBytes,
  isAbortError,
  openExternalMedia,
  revealInExplorer,
} from '../../api';
import { Badge, Button, Modal, Panel, ProtectionBadge, useToast } from '../ui';
import { RgbHistogram } from './RgbHistogram';
import type { CollectionItem, PhotoItem } from '../../types';

export interface PhotoLoupeModalProps {
  activePhoto: PhotoItem | null;
  activeIdx: number | null;
  items: PhotoItem[];
  collections: CollectionItem[];
  onClose: () => void;
  onSelectIndex: (idx: number) => void;
  onPinPhoto: (photo: PhotoItem) => void;
  onUpdateCuration: (photo: PhotoItem, patch: Record<string, unknown>) => Promise<void>;
  onToggleCollection: (photo: PhotoItem, collectionId: string) => Promise<void>;
  onIdentifyBird?: (assetId: string) => void;
}

export const PhotoLoupeModal: React.FC<PhotoLoupeModalProps> = ({
  activePhoto,
  activeIdx,
  items,
  collections,
  onClose,
  onSelectIndex,
  onPinPhoto,
  onUpdateCuration,
  onToggleCollection,
  onIdentifyBird,
}) => {
  const toast = useToast();
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 50, y: 50 });
  const [burstSiblings, setBurstSiblings] = useState<PhotoItem[]>([]);
  const [sharpnessScore, setSharpnessScore] = useState<number | null>(null);
  const [newTag, setNewTag] = useState('');
  const [noteDraft, setNoteDraft] = useState('');

  // Keep latest callbacks/photo in refs so keyboard listener never churns on rating clicks
  const latestRef = useRef({ activePhoto, activeIdx, itemsLen: items.length, onSelectIndex, onUpdateCuration });
  latestRef.current = { activePhoto, activeIdx, itemsLen: items.length, onSelectIndex, onUpdateCuration };

  // Fetch Laplacian focus sharpness & burst siblings with strict AbortController cancellation
  useEffect(() => {
    if (!activePhoto) {
      setBurstSiblings([]);
      setSharpnessScore(null);
      return;
    }

    const controller = new AbortController();
    setNoteDraft(activePhoto.notes || '');
    setZoom(1);
    setPan({ x: 50, y: 50 });
    setSharpnessScore(null);

    if (activePhoto.resourceId) {
      apiGet<{ sharpnessScore: number }>(
        `/api/photos/sharpness?id=${encodeURIComponent(activePhoto.resourceId)}`,
        controller.signal
      )
        .then((r) => {
          if (!controller.signal.aborted) setSharpnessScore(r.sharpnessScore);
        })
        .catch((err) => {
          if (!isAbortError(err)) {
            /* optional sharpness metric */
          }
        });
    }

    if (activePhoto.burstGroupId) {
      apiGet<{ items?: PhotoItem[] }>(
        `/api/photos${buildQuery({ burstGroupId: activePhoto.burstGroupId, pageSize: 30, sort: 'date_asc' })}`,
        controller.signal
      )
        .then((res) => {
          if (!controller.signal.aborted) setBurstSiblings(res.items || []);
        })
        .catch((err) => {
          if (!isAbortError(err) && !controller.signal.aborted) setBurstSiblings([]);
        });
    } else {
      setBurstSiblings([]);
    }

    return () => controller.abort();
  }, [activePhoto?.assetId, activePhoto?.resourceId, activePhoto?.burstGroupId]);

  // Keyboard shortcuts in Loupe (Left / Right / Z / F / 0-5; Escape is handled by Modal)
  useEffect(() => {
    if (!activePhoto) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const cur = latestRef.current;
      if (e.key === 'ArrowRight' && cur.activeIdx !== null && cur.activeIdx < cur.itemsLen - 1) {
        e.preventDefault();
        cur.onSelectIndex(cur.activeIdx + 1);
      } else if (e.key === 'ArrowLeft' && cur.activeIdx !== null && cur.activeIdx > 0) {
        e.preventDefault();
        cur.onSelectIndex(cur.activeIdx - 1);
      } else if (e.key.toLowerCase() === 'z') {
        setZoom((z) => (z === 1 ? 2.5 : 1));
      } else if (e.key.toLowerCase() === 'f' && cur.activePhoto) {
        void cur.onUpdateCuration(cur.activePhoto, { favorite: !cur.activePhoto.favorite });
      } else if (['0', '1', '2', '3', '4', '5'].includes(e.key) && cur.activePhoto) {
        void cur.onUpdateCuration(cur.activePhoto, { rating: Number(e.key) });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [Boolean(activePhoto)]);

  if (!activePhoto) return null;

  const handleReveal = async () => {
    if (!activePhoto.resourceId) return;
    try {
      await revealInExplorer({ resourceId: activePhoto.resourceId });
      toast.info('已在 Windows 资源管理器中定位源文件');
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : '定位源文件失败');
    }
  };

  const handleOpenOriginal = async () => {
    if (!activePhoto.resourceId) return;
    try {
      await openExternalMedia({ resourceId: activePhoto.resourceId, player: 'default' });
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : '打开原图失败');
    }
  };

  const addTag = () => {
    const trimmed = newTag.trim();
    if (!trimmed) return;
    const next = Array.from(new Set([...(activePhoto.tags || []), trimmed]));
    void onUpdateCuration(activePhoto, { tags: next });
    setNewTag('');
  };

  const removeTag = (tag: string) => {
    void onUpdateCuration(activePhoto, { tags: (activePhoto.tags || []).filter((t) => t !== tag) });
  };

  const extLabel = activePhoto.filename.split('.').pop()?.toUpperCase() || 'IMG';
  const sharpnessTone =
    sharpnessScore == null
      ? 'text-ink-muted'
      : sharpnessScore >= 55
        ? 'text-bio'
        : sharpnessScore >= 32
          ? 'text-accent'
          : 'text-warning';
  const sharpnessBar =
    sharpnessScore == null
      ? 'bg-accent'
      : sharpnessScore >= 55
        ? 'bg-bio'
        : sharpnessScore >= 32
          ? 'bg-accent'
          : 'bg-warning';

  const displaySrc = apiUrl(
    zoom > 1
      ? activePhoto.url
      : activePhoto.thumbUrl
        ? activePhoto.thumbUrl.replace(/size=\d+/, 'size=1080')
        : activePhoto.url
  );

  return (
    <Modal
      open={Boolean(activePhoto)}
      onClose={onClose}
      size="2xl"
      icon={<Camera className="w-4 h-4" />}
      title={activePhoto.title}
      subtitle={
        <span className="inline-flex items-center gap-2 font-mono tabular-nums">
          <span>{activePhoto.filename}</span>
          {activeIdx !== null ? (
            <span>
              ({activeIdx + 1}/{items.length})
            </span>
          ) : (
            <Badge tone="warning" size="xs">
              那年今日
            </Badge>
          )}
        </span>
      }
      headerActions={
        <>
          {onIdentifyBird && (
            <Button
              variant="bio"
              size="xs"
              onClick={() => {
                const aid = activePhoto.assetId;
                onClose();
                onIdentifyBird(aid);
              }}
              leftIcon={<Bird className="w-3.5 h-3.5" />}
            >
              AI 识鸟
            </Button>
          )}
          <Button
            variant={zoom > 1 ? 'primary' : 'secondary'}
            size="xs"
            onClick={() => setZoom((z) => (z === 1 ? 2.5 : z === 2.5 ? 4 : 1))}
            leftIcon={zoom > 1 ? <ZoomOut className="w-3.5 h-3.5" /> : <ZoomIn className="w-3.5 h-3.5" />}
          >
            {zoom === 1 ? '100% 放大 (Z)' : `${Math.round(zoom * 100)}% (平移检视)`}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Interactive Pan/Zoom Loupe Canvas + Burst Strip */}
        <div className="lg:col-span-8 space-y-3">
          <div
            onClick={() => setZoom((z) => (z === 1 ? 2.5 : 1))}
            onMouseMove={(e) => {
              if (zoom <= 1) return;
              const rect = e.currentTarget.getBoundingClientRect();
              setPan({
                x: Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100)),
                y: Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100)),
              });
            }}
            className={`aspect-[4/3] bg-black rounded-xl overflow-hidden relative border border-border-subtle flex items-center justify-center select-none ${
              zoom > 1 ? 'cursor-zoom-out' : 'cursor-zoom-in'
            }`}
          >
            <img
              src={displaySrc}
              alt={activePhoto.title}
              className="w-full h-full object-contain transition-transform duration-150 ease-studio"
              style={{
                transform: `scale(${zoom})`,
                transformOrigin: `${pan.x}% ${pan.y}%`,
              }}
            />

            {activeIdx !== null && activeIdx > 0 && (
              <button
                type="button"
                aria-label="上一张照片"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectIndex(activeIdx - 1);
                }}
                className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-shell/85 hover:bg-elevated text-ink-primary flex items-center justify-center border border-border-default transition-colors"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}
            {activeIdx !== null && activeIdx < items.length - 1 && (
              <button
                type="button"
                aria-label="下一张照片"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectIndex(activeIdx + 1);
                }}
                className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-shell/85 hover:bg-elevated text-ink-primary flex items-center justify-center border border-border-default transition-colors"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>

          {/* Burst Siblings Strip */}
          {burstSiblings.length > 1 && (
            <Panel variant="inset" padding="sm" className="space-y-2">
              <div className="text-[11px] font-semibold text-accent flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                同组高速连拍 ({burstSiblings.length} 张 · 点击切换对比合焦锐度)
              </div>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {burstSiblings.map((sb) => {
                  const foundIdx = items.findIndex((x) => x.assetId === sb.assetId);
                  const isCur = sb.assetId === activePhoto.assetId;
                  return (
                    <button
                      key={sb.assetId}
                      type="button"
                      onClick={() => {
                        if (foundIdx >= 0) onSelectIndex(foundIdx);
                        else onPinPhoto(sb);
                      }}
                      className={`shrink-0 w-20 rounded-lg overflow-hidden border transition-colors ${
                        isCur ? 'border-accent ring-1 ring-accent/40' : 'border-border-subtle hover:border-border-strong'
                      }`}
                    >
                      <img
                        src={apiUrl(sb.thumbUrl?.replace(/size=\d+/, 'size=160') || sb.url)}
                        alt={sb.title}
                        className="w-full h-14 object-cover"
                      />
                    </button>
                  );
                })}
              </div>
            </Panel>
          )}
        </div>

        {/* Right Inspector Sidebar */}
        <div className="lg:col-span-4 space-y-3 text-xs">
          {/* Rating & Favorite */}
          <Panel variant="inset" padding="sm" className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1" role="group" aria-label="照片评分">
              {[1, 2, 3, 4, 5].map((star) => {
                const filled = star <= (activePhoto.userRating || 0);
                return (
                  <button
                    key={star}
                    type="button"
                    aria-label={`评分 ${star} 星`}
                    onClick={() =>
                      void onUpdateCuration(activePhoto, {
                        rating: activePhoto.userRating === star ? 0 : star,
                      })
                    }
                    className="p-0.5 transition-transform hover:scale-110"
                  >
                    <Star
                      className={`w-4 h-4 ${
                        filled ? 'text-warning fill-current' : 'text-ink-subtle hover:text-warning'
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            <Button
              variant={activePhoto.favorite ? 'danger' : 'secondary'}
              size="xs"
              onClick={() => void onUpdateCuration(activePhoto, { favorite: !activePhoto.favorite })}
              leftIcon={<Heart className={`w-3.5 h-3.5 ${activePhoto.favorite ? 'fill-current' : ''}`} />}
            >
              {activePhoto.favorite ? '已收藏 (F)' : '收藏 (F)'}
            </Button>
          </Panel>

          {/* RGB Exposure Histogram & Laplacian Sharpness */}
          <Panel variant="inset" padding="sm" className="space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-ink-muted font-semibold flex items-center gap-1.5">
                <BarChart3 className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                RGB 曝光直方图
              </span>
              {sharpnessScore != null && (
                <span className={`font-mono font-semibold tabular-nums flex items-center gap-1 ${sharpnessTone}`}>
                  <Focus className="w-3 h-3" aria-hidden="true" />
                  锐度 {sharpnessScore.toFixed(0)}/100
                </span>
              )}
            </div>
            <RgbHistogram imageUrl={activePhoto.thumbUrl || activePhoto.url} />
            {sharpnessScore != null && (
              <div className="h-1.5 w-full bg-surface rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-200 ${sharpnessBar}`}
                  style={{ width: `${Math.max(4, Math.min(100, sharpnessScore))}%` }}
                />
              </div>
            )}
          </Panel>

          {/* EXIF Specifications */}
          <Panel variant="inset" padding="sm" className="space-y-2.5">
            <div className="text-[11px] text-ink-muted font-semibold flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
              EXIF 拍摄参数
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-[11px]">
              <div>
                <div className="text-ink-muted">机身</div>
                <div className="text-ink-primary font-medium">{activePhoto.camera ?? '—'}</div>
              </div>
              <div>
                <div className="text-ink-muted">镜头</div>
                <div className="text-ink-primary font-medium">{activePhoto.lens ?? '—'}</div>
              </div>
              <div>
                <div className="text-ink-muted">曝光</div>
                <div className="text-ink-primary font-mono tabular-nums">
                  {[activePhoto.aperture, activePhoto.shutter, activePhoto.iso ? `ISO ${activePhoto.iso}` : null]
                    .filter(Boolean)
                    .join(' · ') || '—'}
                </div>
              </div>
              <div>
                <div className="text-ink-muted">焦距</div>
                <div className="text-ink-primary font-mono tabular-nums">
                  {activePhoto.focalLength ? `${activePhoto.focalLength}mm` : '—'}
                </div>
              </div>
              <div>
                <div className="text-ink-muted">尺寸 / 体积</div>
                <div className="text-ink-primary font-mono tabular-nums">
                  {activePhoto.width && activePhoto.height
                    ? `${activePhoto.width}×${activePhoto.height}`
                    : '—'}
                  {activePhoto.sizeBytes ? ` (${formatBytes(activePhoto.sizeBytes)})` : ''}
                </div>
              </div>
              <div>
                <div className="text-ink-muted">格式</div>
                <div className="text-warning font-mono">
                  {activePhoto.hasRaw ? `RAW + ${extLabel}` : extLabel}
                </div>
              </div>
              <div className="col-span-2">
                <div className="text-ink-muted">拍摄时间</div>
                <div className="text-ink-primary font-mono tabular-nums">
                  {activePhoto.takenAt ? new Date(activePhoto.takenAt * 1000).toLocaleString() : '—'}
                </div>
              </div>
            </div>
          </Panel>

          {/* BioCLIP Species Tag */}
          {activePhoto.speciesZH && (
            <Panel variant="bio" padding="sm" className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-bio font-semibold">BioCLIP 2 鸟类标签</span>
                <ProtectionBadge
                  level={activePhoto.protectionLevel}
                  labelZH={activePhoto.protectionZH}
                />
              </div>
              <div className="text-sm font-semibold text-ink-primary">
                {activePhoto.speciesZH}{' '}
                {activePhoto.species && (
                  <span className="italic font-normal text-ink-secondary">({activePhoto.species})</span>
                )}
              </div>
              <div className="text-[11px] text-ink-secondary flex items-center gap-1.5 tabular-nums">
                {activePhoto.birdFamilyZH && <span>{activePhoto.birdFamilyZH} ·</span>}
                {activePhoto.birdConfirmed ? (
                  <span className="inline-flex items-center gap-1 text-bio font-medium">
                    <Check className="w-3 h-3" aria-hidden="true" /> 人工已确认
                  </span>
                ) : (
                  <span>置信度 {((activePhoto.confidence || 0) * 100).toFixed(1)}%</span>
                )}
              </div>
            </Panel>
          )}

          {/* Collections Membership */}
          {collections.length > 0 && (
            <Panel variant="inset" padding="sm" className="space-y-2">
              <div className="text-[11px] text-ink-muted font-semibold flex items-center gap-1.5">
                <FolderPlus className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                所属影集
              </div>
              <div className="flex flex-wrap gap-1.5">
                {collections.map((c) => {
                  const inCol = (activePhoto.collectionIds || []).includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={inCol}
                      onClick={() => void onToggleCollection(activePhoto, c.id)}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                        inCol
                          ? 'bg-accent-tint text-accent border-accent-border font-semibold'
                          : 'bg-surface border-border-subtle text-ink-muted hover:text-ink-primary hover:border-border-default'
                      }`}
                    >
                      {inCol ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                      {c.name}
                    </button>
                  );
                })}
              </div>
            </Panel>
          )}

          {/* GPS Coordinates */}
          {activePhoto.lat != null && activePhoto.lng != null && (
            <Panel
              variant="inset"
              padding="sm"
              className="flex items-center gap-2 text-bio font-mono tabular-nums text-[11px]"
            >
              <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {activePhoto.lat.toFixed(5)}, {activePhoto.lng.toFixed(5)}
              </span>
            </Panel>
          )}

          {/* Tags & Notes */}
          <Panel variant="inset" padding="sm" className="space-y-2">
            <div className="text-[11px] text-ink-muted font-semibold flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
              标签与备注
            </div>
            {(activePhoto.tags || []).length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {(activePhoto.tags || []).map((t) => (
                  <Badge key={t} tone="accent" size="xs">
                    <span>{t}</span>
                    <button
                      type="button"
                      aria-label={`移除标签 ${t}`}
                      onClick={() => removeTag(t)}
                      className="hover:text-ink-primary ml-0.5"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </Badge>
                ))}
              </div>
            )}
            <div className="flex gap-1.5">
              <input
                type="text"
                value={newTag}
                aria-label="添加标签"
                onChange={(e) => setNewTag(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') addTag();
                }}
                placeholder="添加标签..."
                className="flex-1 h-7 px-2.5 rounded-lg bg-surface border border-border-default text-xs text-ink-primary placeholder:text-ink-muted"
              />
              <Button
                variant="secondary"
                size="xs"
                iconOnly
                aria-label="确认添加标签"
                onClick={addTag}
                leftIcon={<Plus className="w-3.5 h-3.5" />}
              />
            </div>
            <textarea
              rows={2}
              value={noteDraft}
              aria-label="照片备注"
              onChange={(e) => setNoteDraft(e.target.value)}
              onBlur={() => {
                if (noteDraft !== (activePhoto.notes || '')) {
                  void onUpdateCuration(activePhoto, { notes: noteDraft });
                }
              }}
              placeholder="备注（失焦自动保存到本地目录）..."
              className="w-full px-2.5 py-1.5 rounded-lg bg-surface border border-border-default text-xs text-ink-primary placeholder:text-ink-muted"
            />
          </Panel>

          {/* Native Windows OS Actions */}
          {activePhoto.resourceId && (
            <div className="flex gap-2">
              <Button
                variant="secondary"
                size="sm"
                className="flex-1"
                onClick={() => void handleReveal()}
                leftIcon={<FolderOpen className="w-3.5 h-3.5 text-accent" />}
              >
                资源管理器定位
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="flex-1"
                onClick={() => void handleOpenOriginal()}
                leftIcon={<ExternalLink className="w-3.5 h-3.5 text-bio" />}
              >
                系统原图打开
              </Button>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
};
