import React, { useMemo, useState } from 'react';
import {
  Award,
  Camera,
  Copy,
  Focus,
  Folder,
  FolderOpen,
  Heart,
  Images,
  Sparkles,
} from 'lucide-react';
import { apiGet, apiSend, apiUrl, buildQuery, formatBytes, revealInExplorer } from '../../api';
import { useFacets } from '../../hooks';
import { Badge, Button, EmptyState, Panel, SelectField, useToast } from '../ui';
import type { DuplicateAudit, SimilarPhotoAudit } from '../../types';

export interface DuplicateAndSimilarSectionProps {
  onLibraryChanged: () => void;
}

const HAMMING_OPTIONS = [
  { value: '4', label: '极高相似 (dHash <= 4)' },
  { value: '6', label: '连拍推荐 (dHash <= 6)' },
  { value: '9', label: '宽松场景 (dHash <= 9)' },
];

export const DuplicateAndSimilarSection: React.FC<DuplicateAndSimilarSectionProps> = ({
  onLibraryChanged,
}) => {
  const toast = useToast();
  const { facets } = useFacets();

  const [dups, setDups] = useState<DuplicateAudit | null>(null);
  const [scanningDups, setScanningDups] = useState(false);

  const [similarData, setSimilarData] = useState<SimilarPhotoAudit | null>(null);
  const [scanningSimilar, setScanningSimilar] = useState(false);
  const [similarHamming, setSimilarHamming] = useState<string>('6');
  const [similarFolder, setSimilarFolder] = useState<string>('');
  const [favSaved, setFavSaved] = useState<Record<string, boolean>>({});

  const folderOptions = useMemo(
    () =>
      (facets.photoFolders || []).map((f) => ({
        value: f.value,
        label: `${f.value} (${f.count.toLocaleString()})`,
      })),
    [facets.photoFolders]
  );

  const scanDuplicates = async () => {
    setScanningDups(true);
    try {
      const res = await apiGet<DuplicateAudit>('/api/library/duplicates?limit=60');
      setDups(res);
      if (res.groupCount === 0) {
        toast.success('重复文件体检完成，未发现跨目录完全重复的大文件');
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '重复文件扫描失败');
    } finally {
      setScanningDups(false);
    }
  };

  const scanSimilarPhotos = async () => {
    setScanningSimilar(true);
    try {
      const qs = buildQuery({
        maxHamming: Number(similarHamming),
        maxScan: 500,
        folder: similarFolder || undefined,
        limit: 30,
      });
      const res = await apiGet<SimilarPhotoAudit>(`/api/library/similar-photos${qs}`);
      setSimilarData(res);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '相似照片分析失败');
    } finally {
      setScanningSimilar(false);
    }
  };

  const keepAsFavorite = async (assetId: string) => {
    try {
      await apiSend('POST', '/api/curation', { assetId, favorite: true });
      setFavSaved((prev) => ({ ...prev, [assetId]: true }));
      toast.success('已将最清晰原片加入个人收藏 (ADR-001 绝不删除其他原片)');
      onLibraryChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '收藏更新失败');
    }
  };

  const handleReveal = async (target: { path?: string; resourceId?: string }) => {
    try {
      await revealInExplorer(target);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '定位原文件失败');
    }
  };

  return (
    <div className="space-y-4">
      {/* Read-Only SHA-256 Duplicate File Audit */}
      <Panel
        variant="surface"
        padding="md"
        title="重复大文件只读体检"
        subtitle="基于文件体积与首中尾 SHA-256 指纹精准定位跨目录重复副本，仅定位不删除，确保数据安全。"
        icon={<Copy className="w-4 h-4 text-warning" aria-hidden="true" />}
        headerRight={
          <Button
            variant="primary"
            size="sm"
            loading={scanningDups}
            leftIcon={<Sparkles className="w-3.5 h-3.5" />}
            onClick={() => void scanDuplicates()}
          >
            {scanningDups ? '正在校验指纹...' : '扫描重复文件'}
          </Button>
        }
      >
        {dups ? (
          <div className="space-y-3">
            <div className="px-3.5 py-2 rounded-lg bg-inset border border-border-subtle text-xs flex flex-wrap items-center justify-between gap-2 tabular-nums">
              <span className="text-ink-secondary">
                共发现 <span className="text-warning font-bold font-mono">{dups.groupCount}</span> 组重复文件
              </span>
              <span className="font-mono text-bio font-medium">
                可回收冗余空间: {formatBytes(dups.reclaimableBytes)}
              </span>
            </div>

            {dups.groups.length === 0 ? (
              <EmptyState
                compact
                icon={<Copy className="w-5 h-5" />}
                title="未发现重复文件"
                description="当前索引的媒体目录中未检测到完全一致的多余副本。"
              />
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {dups.groups.map((grp) => (
                  <div
                    key={grp.hash}
                    className="p-3 rounded-lg bg-inset border border-border-subtle text-xs space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
                      <span className="text-warning font-semibold">
                        {grp.count} 份相同文件 ({grp.kind})
                      </span>
                      <span className="text-ink-muted">
                        单份 {formatBytes(grp.byteSize)} · 冗余 {formatBytes(grp.wastedBytes)}
                      </span>
                    </div>
                    {grp.files.map((file) => (
                      <div
                        key={file.path}
                        className="flex items-center justify-between gap-2 text-[11px] text-ink-secondary"
                      >
                        <span className="font-mono truncate">{file.path}</span>
                        <Button
                          variant="ghost"
                          size="xs"
                          leftIcon={<FolderOpen className="w-3 h-3 text-accent" />}
                          onClick={() => void handleReveal({ path: file.path })}
                          className="shrink-0"
                        >
                          定位
                        </Button>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-ink-muted">
            点击右上角“扫描重复文件”即可按 SHA-256 指纹排查跨文件夹冗余大文件。
          </p>
        )}
      </Panel>

      {/* Perceptual dHash Visual Near-Duplicate & Sharpness Keeper */}
      <Panel
        variant="surface"
        padding="md"
        title="视觉相似照片与连拍择优"
        subtitle="64 位感知 dHash 聚合连拍/重拍相似画面，并结合拉普拉斯合焦锐度自动评选最清晰原片，严格只读绝不删源片。"
        icon={<Images className="w-4 h-4 text-accent" aria-hidden="true" />}
        headerRight={
          <div className="flex flex-wrap items-center gap-2">
            <SelectField
              aria-label="相似照片扫描目录"
              value={similarFolder}
              onChange={setSimilarFolder}
              placeholder="最近 500 张照片"
              options={folderOptions}
              className="max-w-[180px]"
            />
            <SelectField
              aria-label="感知哈希相似阈值"
              value={similarHamming}
              onChange={setSimilarHamming}
              options={HAMMING_OPTIONS}
            />
            <Button
              variant="primary"
              size="sm"
              loading={scanningSimilar}
              leftIcon={<Focus className="w-3.5 h-3.5" />}
              onClick={() => void scanSimilarPhotos()}
            >
              {scanningSimilar ? '计算感知指纹...' : '查找相似连拍'}
            </Button>
          </div>
        }
      >
        {similarData ? (
          <div className="space-y-3">
            <div className="px-3.5 py-2 rounded-lg bg-inset border border-border-subtle text-xs flex flex-wrap items-center justify-between gap-2 tabular-nums">
              <span className="text-ink-secondary">
                已扫描{' '}
                <span className="font-mono text-ink-primary font-semibold">
                  {similarData.scannedCount.toLocaleString()}
                </span>{' '}
                张（本次新计算 {similarData.newlyHashed.toLocaleString()} 张 dHash，自动缓存复用）
              </span>
              <span className="font-mono text-accent font-semibold">
                发现 {similarData.groupCount} 组视觉相似连拍
              </span>
            </div>

            {similarData.groups.length === 0 ? (
              <EmptyState
                compact
                icon={<Images className="w-5 h-5" />}
                title="未检测到高度相似的连拍组"
                description="可尝试放宽阈值至 dHash <= 9 或切换到具体的拍摄目录后重新扫描。"
              />
            ) : (
              <div className="space-y-3 max-h-[460px] overflow-y-auto pr-1">
                {similarData.groups.map((grp, gi) => (
                  <div
                    key={grp.groupId || gi}
                    className="p-3 rounded-xl bg-inset border border-border-subtle space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                      <span className="font-semibold text-ink-primary flex items-center flex-wrap gap-1.5">
                        <span>相似组 #{gi + 1}</span>
                        <span className="text-accent font-mono">· {grp.count} 张</span>
                        {grp.folder && (
                          <span className="inline-flex items-center gap-1 text-ink-muted font-normal ml-1">
                            <Folder className="w-3 h-3" aria-hidden="true" />
                            {grp.folder}
                          </span>
                        )}
                      </span>
                      <span className="text-[11px] font-mono text-warning">
                        最高锐度 {grp.bestSharpness}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                      {grp.items.map((item) => {
                        const isFav = Boolean(favSaved[item.assetId]);
                        return (
                          <div
                            key={item.assetId}
                            className={`rounded-xl overflow-hidden border bg-surface flex flex-col ${
                              item.isSharpest ? 'border-warning-border' : 'border-border-subtle'
                            }`}
                          >
                            <div className="relative h-24 bg-black overflow-hidden">
                              {item.thumbUrl ? (
                                <img
                                  src={apiUrl(item.thumbUrl)}
                                  alt={item.title}
                                  loading="lazy"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-ink-subtle">
                                  <Camera className="w-5 h-5" aria-hidden="true" />
                                </div>
                              )}
                              {item.isSharpest && (
                                <div className="absolute top-1.5 left-1.5">
                                  <Badge
                                    tone="warning"
                                    solid
                                    size="xs"
                                    icon={<Award className="w-3 h-3" />}
                                  >
                                    最清晰
                                  </Badge>
                                </div>
                              )}
                              <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded-md bg-black/80 text-accent text-[11px] font-mono tabular-nums leading-none">
                                锐度 {item.sharpnessScore} · {item.similarityPct}%
                              </span>
                            </div>

                            <div className="p-2 text-[11px] space-y-1.5 flex-1 flex flex-col justify-between">
                              <div
                                className="text-ink-primary font-mono truncate"
                                title={item.filename}
                              >
                                {item.filename}
                              </div>
                              <div className="flex items-center gap-1">
                                <Button
                                  variant={isFav ? 'danger' : 'secondary'}
                                  size="xs"
                                  className="flex-1"
                                  leftIcon={
                                    <Heart className={`w-3 h-3 ${isFav ? 'fill-current' : ''}`} />
                                  }
                                  onClick={() => void keepAsFavorite(item.assetId)}
                                >
                                  {isFav ? '已收藏' : '收藏'}
                                </Button>
                                {item.resourceId && (
                                  <Button
                                    variant="secondary"
                                    size="xs"
                                    iconOnly
                                    aria-label={`在资源管理器定位 ${item.filename}`}
                                    title="在资源管理器定位原片"
                                    onClick={() =>
                                      void handleReveal({ resourceId: item.resourceId })
                                    }
                                    leftIcon={<FolderOpen className="w-3 h-3 text-accent" />}
                                  />
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-ink-muted">
            选择目录和 dHash 阈值后点击“查找相似连拍”，快速找出合焦最锐利的精选原片。
          </p>
        )}
      </Panel>
    </div>
  );
};
