import React from 'react';
import { Archive, CheckCircle2, FolderOpen, FolderPlus, HardDrive, RefreshCw } from 'lucide-react';
import { formatBytes, revealInExplorer } from '../../api';
import { Badge, Button, EmptyState, Panel, useToast } from '../ui';
import type { CatalogBackup, DriveInfo } from '../../types';

export interface BackupAndDrivesSectionProps {
  backups: CatalogBackup[];
  creatingBackup: boolean;
  restoringBackup: string | null;
  drives: DriveInfo[];
  onCreateBackup: () => Promise<void>;
  onRequestRestore: (filename: string) => void;
  onAddFolder: (path: string) => Promise<void>;
}

export const BackupAndDrivesSection: React.FC<BackupAndDrivesSectionProps> = ({
  backups,
  creatingBackup,
  restoringBackup,
  drives,
  onCreateBackup,
  onRequestRestore,
  onAddFolder,
}) => {
  const toast = useToast();

  const handleReveal = async (path: string) => {
    try {
      await revealInExplorer({ path });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '无法定位快照文件');
    }
  };

  return (
    <div className="space-y-4">
      {/* Online SQLite Catalog Backup ZIP */}
      <Panel
        variant="surface"
        padding="md"
        title="本地目录数据库在线安全快照"
        subtitle="使用 SQLite 在线热备份 API 将观鸟名录、人工复核原型、星级收藏、影集与全文索引打包压缩至本地备份目录，随时可迁移还原。"
        icon={<Archive className="w-4 h-4 text-bio" aria-hidden="true" />}
        headerRight={
          <Button
            variant="bio"
            size="sm"
            loading={creatingBackup}
            leftIcon={<Archive className="w-3.5 h-3.5" />}
            onClick={() => void onCreateBackup()}
          >
            {creatingBackup ? '正在打包快照...' : '立即创建快照 ZIP'}
          </Button>
        }
      >
        {backups.length > 0 ? (
          <div className="divide-y divide-border-subtle rounded-xl bg-inset border border-border-subtle px-3.5">
            {backups.slice(0, 6).map((b) => {
              const isRestoring = restoringBackup === b.filename;
              return (
                <div
                  key={b.filename}
                  className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-mono text-ink-primary truncate">{b.filename}</div>
                    <div className="text-[11px] text-ink-muted tabular-nums mt-0.5">
                      {new Date(b.createdAt * 1000).toLocaleString()} · {formatBytes(b.sizeBytes)}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      variant="outline"
                      size="xs"
                      loading={isRestoring}
                      disabled={Boolean(restoringBackup) && !isRestoring}
                      title="在线恢复此目录快照（恢复前自动创建应急备份）"
                      leftIcon={<RefreshCw className="w-3 h-3 text-warning" />}
                      onClick={() => onRequestRestore(b.filename)}
                    >
                      {isRestoring ? '恢复中' : '安全恢复'}
                    </Button>
                    <Button
                      variant="secondary"
                      size="xs"
                      leftIcon={<FolderOpen className="w-3 h-3 text-accent" />}
                      onClick={() => void handleReveal(b.path)}
                    >
                      定位文件
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <EmptyState
            compact
            icon={<Archive className="w-5 h-5" />}
            title="尚未创建目录快照"
            description="建议在完成大批量观鸟确认或影集整理后点击右上角“立即创建快照 ZIP”进行本地冷备。"
          />
        )}
      </Panel>

      {/* Windows Drives Grid */}
      {drives.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-ink-muted flex items-center gap-1.5">
              <HardDrive className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
              本地与挂载磁盘卷 ({drives.length})
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {drives.map((drive) => {
              const usedBytes = Math.max(0, drive.totalBytes - drive.freeBytes);
              const usedPct = drive.totalBytes > 0 ? (usedBytes / drive.totalBytes) * 100 : 0;

              return (
                <Panel
                  key={drive.id}
                  variant="surface"
                  padding="md"
                  className="hover:border-border-default transition-colors space-y-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-elevated border border-border-subtle flex items-center justify-center text-accent font-bold font-mono text-xs shrink-0">
                        {drive.path.replace('\\', '')}
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-ink-primary truncate">
                          {drive.label}
                        </div>
                        <div className="text-[11px] text-ink-muted truncate">{drive.type}</div>
                      </div>
                    </div>
                    <Badge tone="bio" size="xs" mono>
                      {drive.filesystem}
                    </Badge>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-[11px] text-ink-muted font-mono tabular-nums">
                      <span>已用: {formatBytes(usedBytes)}</span>
                      <span>总计: {formatBytes(drive.totalBytes)}</span>
                    </div>
                    <div className="w-full h-1.5 bg-inset rounded-full overflow-hidden border border-border-subtle">
                      <div
                        className={`h-full rounded-full transition-[width] duration-300 ${
                          usedPct >= 90 ? 'bg-danger' : usedPct >= 75 ? 'bg-warning' : 'bg-accent'
                        }`}
                        style={{ width: `${Math.min(100, usedPct)}%` }}
                      />
                    </div>
                  </div>

                  <div className="pt-2.5 border-t border-border-subtle flex items-center justify-between gap-2 text-xs">
                    <span className="flex items-center gap-1 text-bio text-[11px] font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      只读保护
                    </span>
                    <div className="flex items-center gap-2.5">
                      <span className="text-[11px] text-ink-muted font-mono tabular-nums">
                        剩余 {formatBytes(drive.freeBytes)}
                      </span>
                      <Button
                        variant="ghost"
                        size="xs"
                        leftIcon={<FolderPlus className="w-3 h-3 text-accent" />}
                        onClick={() => void onAddFolder(drive.path)}
                      >
                        挂载入库
                      </Button>
                    </div>
                  </div>
                </Panel>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
