import React, { useState } from 'react';
import {
  AlertCircle,
  Database,
  FolderCheck,
  FolderOpen,
  FolderPlus,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Zap,
} from 'lucide-react';
import { formatBytes, revealInExplorer } from '../../api';
import { Badge, Button, EmptyState, Panel, useToast } from '../ui';
import type { LibraryHealth, LibraryRoot, ScanStatus } from '../../types';

export interface LibraryRootsSectionProps {
  roots: LibraryRoot[];
  catalogDir: string;
  health: LibraryHealth | null;
  scan: ScanStatus | null;
  busy: boolean;
  clearingCache: boolean;
  onAddFolder: (path: string) => Promise<void>;
  onPickFolder: () => Promise<void>;
  onRescan: (id: string, forceFull?: boolean) => Promise<void>;
  onRequestRemove: (root: LibraryRoot) => void;
  onClearThumbCache: () => Promise<void>;
}

function formatRootCounts(root: LibraryRoot): string {
  const c = root.counts || {};
  const parts = [
    c.photo ? `${c.photo.toLocaleString()} 照片` : null,
    c.film ? `${c.film.toLocaleString()} 影片` : null,
    c.series ? `${c.series.toLocaleString()} 剧集` : null,
    c.album ? `${c.album.toLocaleString()} 专辑` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : '尚未发现媒体';
}

export const LibraryRootsSection: React.FC<LibraryRootsSectionProps> = ({
  roots,
  catalogDir,
  health,
  scan,
  busy,
  clearingCache,
  onAddFolder,
  onPickFolder,
  onRescan,
  onRequestRemove,
  onClearThumbCache,
}) => {
  const toast = useToast();
  const [typedPath, setTypedPath] = useState('');

  const handleSubmitPath = async () => {
    const trimmed = typedPath.trim();
    if (!trimmed) {
      await onPickFolder();
      return;
    }
    await onAddFolder(trimmed);
    setTypedPath('');
  };

  const handleReveal = async (path: string) => {
    try {
      await revealInExplorer({ path });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '无法在资源管理器中定位目录');
    }
  };

  return (
    <div className="space-y-4">
      {/* Safety & Catalog Storage Overview */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Panel variant="bio" padding="md">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-bio shrink-0 mt-0.5" aria-hidden="true" />
            <div className="text-xs space-y-1 min-w-0">
              <div className="text-bio font-semibold">ADR-001: 严格只读数据源保护</div>
              <p className="text-ink-secondary leading-5">
                所有本地硬盘与 NAS 共享仅以只读方式扫描。绝不向源媒体文件夹写入缩略图、数据库或转码产物。
              </p>
            </div>
          </div>
        </Panel>

        <Panel variant="surface" padding="md">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <Database className="w-5 h-5 text-accent shrink-0 mt-0.5" aria-hidden="true" />
              <div className="text-xs space-y-1 min-w-0">
                <div className="text-ink-primary font-semibold">SSD 目录索引与缩略图缓存</div>
                <p className="text-ink-secondary font-mono text-[11px] truncate">
                  {catalogDir || '%LOCALAPPDATA%\\LocalShelfCatalog'}
                </p>
                {health?.storageBytes && (
                  <p className="text-[11px] text-ink-muted tabular-nums">
                    缩略图缓存: {(health.storageBytes.thumbFiles ?? 0).toLocaleString()} 个文件 (
                    {formatBytes(health.storageBytes.thumbCache)})
                  </p>
                )}
              </div>
            </div>

            <Button
              variant="secondary"
              size="xs"
              loading={clearingCache}
              onClick={onClearThumbCache}
              className="shrink-0"
            >
              {clearingCache ? '清理中' : '清理缓存'}
            </Button>
          </div>
        </Panel>
      </div>

      {/* Library Root Folders */}
      <Panel
        variant="surface"
        padding="md"
        title="媒体库根目录"
        icon={<FolderCheck className="w-4 h-4 text-accent" aria-hidden="true" />}
        headerRight={
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={typedPath}
              onChange={(e) => setTypedPath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && typedPath.trim()) {
                  void handleSubmitPath();
                }
              }}
              aria-label="输入本地或 UNC 媒体目录路径"
              placeholder="输入本地或 UNC 路径，如 D:\Media"
              className="w-60 h-8 px-2.5 rounded-lg bg-inset border border-border-default text-xs text-ink-primary placeholder:text-ink-muted font-mono"
            />
            <Button
              variant="primary"
              size="sm"
              leftIcon={<FolderPlus className="w-3.5 h-3.5" />}
              onClick={() => void handleSubmitPath()}
            >
              {typedPath.trim() ? '添加路径' : '浏览文件夹…'}
            </Button>
            {roots.length > 0 && (
              <>
                <Button
                  variant="bio"
                  size="sm"
                  disabled={busy}
                  title="仅扫描时间戳或文件数量发生变化的目录，大库秒级同步"
                  leftIcon={<Zap className={`w-3.5 h-3.5 ${busy ? 'animate-pulse' : ''}`} />}
                  onClick={() => void onRescan('all', false)}
                >
                  全部增量快扫
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  title="强制完整重新遍历所有目录与文件"
                  leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />}
                  onClick={() => void onRescan('all', true)}
                >
                  全量重扫
                </Button>
              </>
            )}
          </div>
        }
      >
        <div className="space-y-3">
          {busy && scan && (
            <div className="px-3.5 py-2.5 rounded-lg bg-accent-tint border border-accent-border text-xs text-accent flex items-center gap-2 tabular-nums">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
              <span className="truncate">
                正在扫描 {scan.path || '…'} — 已遍历 {scan.filesSeen.toLocaleString()} 个文件
                {scan.phase ? ` (${scan.phase})` : ''}
                {scan.queued.length > 0 ? ` · ${scan.queued.length} 个排队中` : ''}
              </span>
            </div>
          )}

          {!busy && scan?.error && (
            <div className="px-3.5 py-2.5 rounded-lg bg-warning-tint border border-warning-border text-xs text-warning flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>上次扫描错误: {scan.error}</span>
            </div>
          )}

          {roots.length === 0 ? (
            <EmptyState
              compact
              icon={<FolderPlus className="w-5 h-5" />}
              title="尚未挂载媒体库目录"
              description="各工坊当前显示示例数据。添加本地磁盘文件夹或 NAS 共享目录后，立即以只读模式建立索引并切换为您的真实资产。"
              action={
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<FolderPlus className="w-3.5 h-3.5" />}
                  onClick={() => void onPickFolder()}
                >
                  选择媒体文件夹
                </Button>
              }
            />
          ) : (
            <div className="divide-y divide-border-subtle">
              {roots.map((root) => {
                const isScanning =
                  busy && (scan?.rootId === root.id || scan?.queued.includes(root.id));
                const summary = root.lastScanSummary;

                return (
                  <div
                    key={root.id}
                    className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="text-[13px] font-mono font-medium text-ink-primary truncate">
                        {root.path}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-muted tabular-nums">
                        <span>{formatRootCounts(root)}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {root.lastScanDate
                            ? `上次扫描 ${new Date(root.lastScanDate * 1000).toLocaleString()}`
                            : '未扫描'}
                          {summary?.durationSeconds != null ? ` (${summary.durationSeconds}s)` : ''}
                        </span>
                        {summary?.incremental && (
                          <Badge tone="bio" size="xs" mono icon={<Zap className="w-3 h-3" />}>
                            增量跳过 {Number(summary.skippedDirs ?? 0)} 未变目录
                          </Badge>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        variant="secondary"
                        size="xs"
                        iconOnly
                        aria-label={`在资源管理器中打开 ${root.path}`}
                        title="在资源管理器中打开"
                        onClick={() => void handleReveal(root.path)}
                        leftIcon={<FolderOpen className="w-3.5 h-3.5" />}
                      />
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={isScanning}
                        title="目录级增量快扫（秒级跳过未改动文件夹）"
                        leftIcon={<Zap className="w-3 h-3 text-bio" />}
                        onClick={() => void onRescan(root.id, false)}
                      >
                        增量快扫
                      </Button>
                      <Button
                        variant="secondary"
                        size="xs"
                        iconOnly
                        disabled={isScanning}
                        aria-label={`强制全量重扫 ${root.path}`}
                        title="强制全量重扫"
                        onClick={() => void onRescan(root.id, true)}
                        leftIcon={
                          <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
                        }
                      />
                      <Button
                        variant="danger"
                        size="xs"
                        iconOnly
                        disabled={isScanning}
                        aria-label={`从索引移除 ${root.path}`}
                        title="从索引移除（不删除原文件）"
                        onClick={() => onRequestRemove(root)}
                        leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Panel>
    </div>
  );
};
