import React, { useCallback, useEffect, useRef, useState } from 'react';
import { HardDrive } from 'lucide-react';
import { apiGet, apiSend, formatBytes, isAbortError } from '../api';
import { useFacets } from '../hooks';
import { ConfirmDialog, StudioHeader, useToast } from './ui';
import { LibraryRootsSection } from './drives/LibraryRootsSection';
import { LibraryHealthSection } from './drives/LibraryHealthSection';
import { DuplicateAndSimilarSection } from './drives/DuplicateAndSimilarSection';
import { BackupAndDrivesSection } from './drives/BackupAndDrivesSection';
import type { CatalogBackup, DriveInfo, LibraryHealth, LibraryRoot, ScanStatus } from '../types';

interface Props {
  drives: DriveInfo[];
  catalogDir: string;
  onLibraryChanged: () => void;
}

const POLL_BUSY_MS = 1000;
const POLL_IDLE_MS = 8000;

export const DriveManager: React.FC<Props> = ({ drives, catalogDir, onLibraryChanged }) => {
  const toast = useToast();
  const { refreshFacets } = useFacets();

  const [roots, setRoots] = useState<LibraryRoot[]>([]);
  const [scan, setScan] = useState<ScanStatus | null>(null);
  const [health, setHealth] = useState<LibraryHealth | null>(null);
  const [backups, setBackups] = useState<CatalogBackup[]>([]);

  const [clearingCache, setClearingCache] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState<string | null>(null);
  const [confirmRemoveRoot, setConfirmRemoveRoot] = useState<LibraryRoot | null>(null);
  const [removingRoot, setRemovingRoot] = useState(false);
  const [confirmRestoreFilename, setConfirmRestoreFilename] = useState<string | null>(null);

  const wasBusyRef = useRef(false);
  const schedulePollRef = useRef<((delayMs: number) => void) | null>(null);

  const loadRootsAndHealth = useCallback((signal?: AbortSignal) => {
    apiGet<LibraryRoot[]>('/api/roots', signal)
      .then((d) => !signal?.aborted && setRoots(Array.isArray(d) ? d : []))
      .catch(() => {});
    apiGet<LibraryHealth>('/api/library/health', signal)
      .then((d) => !signal?.aborted && setHealth(d))
      .catch(() => {});
    apiGet<CatalogBackup[]>('/api/catalog/backups', signal)
      .then((d) => !signal?.aborted && setBackups(Array.isArray(d) ? d : []))
      .catch(() => {});
  }, []);

  const busy = Boolean(scan && (scan.state !== 'idle' || scan.queued.length > 0));

  // Adaptive scan status polling: 1s while scanning/queued, backs off to 8s when idle
  useEffect(() => {
    const controller = new AbortController();
    let timerId: number | null = null;

    loadRootsAndHealth(controller.signal);

    const scheduleNext = (delayMs: number) => {
      if (timerId !== null) window.clearTimeout(timerId);
      if (controller.signal.aborted) return;
      timerId = window.setTimeout(() => {
        void pollOnce();
      }, delayMs);
    };

    const pollOnce = async () => {
      try {
        const st = await apiGet<ScanStatus>('/api/scan/status', controller.signal);
        if (controller.signal.aborted) return;
        setScan(st);
        const nowBusy = st.state !== 'idle' || st.queued.length > 0;
        if (wasBusyRef.current && !nowBusy) {
          loadRootsAndHealth(controller.signal);
          refreshFacets();
          onLibraryChanged();
        }
        wasBusyRef.current = nowBusy;
        scheduleNext(nowBusy ? POLL_BUSY_MS : POLL_IDLE_MS);
      } catch (err) {
        if (!isAbortError(err) && !controller.signal.aborted) {
          scheduleNext(POLL_IDLE_MS);
        }
      }
    };

    schedulePollRef.current = scheduleNext;
    void pollOnce();

    return () => {
      schedulePollRef.current = null;
      controller.abort();
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [loadRootsAndHealth, refreshFacets, onLibraryChanged]);

  const addFolder = useCallback(
    async (path: string) => {
      const trimmed = path.trim();
      if (!trimmed) return;
      try {
        await apiSend('POST', '/api/roots', { path: trimmed });
        wasBusyRef.current = true;
        loadRootsAndHealth();
        schedulePollRef.current?.(250);
        toast.success(`已添加只读媒体库根目录 ${trimmed}，正在后台扫描`);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : '添加媒体目录失败');
      }
    },
    [loadRootsAndHealth, toast]
  );

  const pickFolder = useCallback(async () => {
    if (!window.electronAPI) {
      toast.warning('桌面文件夹选择器仅在 Electron 桌面版中可用，请在输入框直接粘贴路径。');
      return;
    }
    const folder = await window.electronAPI.selectDrive();
    if (folder) await addFolder(folder);
  }, [addFolder, toast]);

  const rescan = useCallback(
    async (id: string, forceFull = false) => {
      try {
        await apiSend('POST', '/api/roots/rescan', { id, forceFull });
        wasBusyRef.current = true;
        schedulePollRef.current?.(250);
        toast.info(
          forceFull
            ? '已加入全量重新扫描队列'
            : '已加入目录时间戳增量快扫队列（自动跳过未改动目录）'
        );
      } catch (e) {
        toast.error(e instanceof Error ? e.message : '触发扫描失败');
      }
    },
    [toast]
  );

  const confirmRemove = async () => {
    if (!confirmRemoveRoot) return;
    setRemovingRoot(true);
    try {
      await apiSend('DELETE', `/api/roots?id=${encodeURIComponent(confirmRemoveRoot.id)}`);
      toast.success(`已从索引移除 ${confirmRemoveRoot.path}（原硬盘文件未受影响）`);
      setConfirmRemoveRoot(null);
      loadRootsAndHealth();
      refreshFacets();
      onLibraryChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '移除目录失败');
    } finally {
      setRemovingRoot(false);
    }
  };

  const clearThumbCache = async () => {
    setClearingCache(true);
    try {
      const res = await apiSend<{ filesRemoved: number; freedBytes: number }>(
        'POST',
        '/api/cache/clear-thumbs'
      );
      toast.success(
        `已清理 ${res.filesRemoved.toLocaleString()} 个缩略图缓存，释放 ${formatBytes(res.freedBytes)}`
      );
      loadRootsAndHealth();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '清理缓存失败');
    } finally {
      setClearingCache(false);
    }
  };

  const createCatalogBackup = async () => {
    setCreatingBackup(true);
    try {
      const res = await apiSend<{ backup?: CatalogBackup }>('POST', '/api/catalog/backup', {});
      toast.success(
        `已生成目录安全快照 ${res.backup?.filename || ''} (${formatBytes(res.backup?.sizeBytes || 0)})`
      );
      apiGet<CatalogBackup[]>('/api/catalog/backups')
        .then((d) => setBackups(Array.isArray(d) ? d : []))
        .catch(() => {});
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '创建目录快照失败');
    } finally {
      setCreatingBackup(false);
    }
  };

  const confirmRestore = async () => {
    if (!confirmRestoreFilename) return;
    const filename = confirmRestoreFilename;
    setRestoringBackup(filename);
    try {
      const res = await apiSend<{
        restoredFrom?: string;
        safetyBackup?: { filename?: string };
      }>('POST', '/api/catalog/restore', { filename });
      toast.success(
        `已在线恢复快照 ${res.restoredFrom || filename}（应急备份：${res.safetyBackup?.filename || '已保存'}）`
      );
      setConfirmRestoreFilename(null);
      loadRootsAndHealth();
      refreshFacets();
      onLibraryChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '在线恢复快照失败');
    } finally {
      setRestoringBackup(null);
    }
  };

  return (
    <div className="space-y-5">
      <StudioHeader
        icon={HardDrive}
        title="硬盘仓与库体检哨兵"
        subtitleEn="Storage & Library Health"
        description="管理本地磁盘与 NAS 媒体库根目录 · 全库容量分布与器材统计 · 重复文件与视觉连拍体检 · 在线数据库热备份与还原"
      />

      <LibraryRootsSection
        roots={roots}
        catalogDir={catalogDir}
        health={health}
        scan={scan}
        busy={busy}
        clearingCache={clearingCache}
        onAddFolder={addFolder}
        onPickFolder={pickFolder}
        onRescan={rescan}
        onRequestRemove={setConfirmRemoveRoot}
        onClearThumbCache={clearThumbCache}
      />

      <LibraryHealthSection health={health} />

      <DuplicateAndSimilarSection onLibraryChanged={onLibraryChanged} />

      <BackupAndDrivesSection
        backups={backups}
        creatingBackup={creatingBackup}
        restoringBackup={restoringBackup}
        drives={drives}
        onCreateBackup={createCatalogBackup}
        onRequestRestore={setConfirmRestoreFilename}
        onAddFolder={addFolder}
      />

      {/* Styled In-App Confirmation Dialogs (Zero blocking window.confirm!) */}
      <ConfirmDialog
        open={Boolean(confirmRemoveRoot)}
        onClose={() => setConfirmRemoveRoot(null)}
        onConfirm={confirmRemove}
        loading={removingRoot}
        tone="danger"
        title="移除媒体库根目录"
        confirmLabel="确认移除索引"
        message={
          confirmRemoveRoot
            ? `确定要从 LocalShelf 索引中移除 "${confirmRemoveRoot.path}" 吗？\n\n仅删除本地 SQLite 索引记录，绝不触碰或修改您的硬盘原始媒体文件。`
            : ''
        }
      />

      <ConfirmDialog
        open={Boolean(confirmRestoreFilename)}
        onClose={() => setConfirmRestoreFilename(null)}
        onConfirm={confirmRestore}
        loading={Boolean(restoringBackup)}
        tone="warning"
        title="在线恢复目录数据库快照"
        confirmLabel="确认安全恢复"
        message={
          confirmRestoreFilename
            ? `确定要在线恢复目录快照 "${confirmRestoreFilename}" 吗？\n\n安全保障：恢复前系统会自动为当前数据库创建一份 localshelf_pre_restore_*.zip 应急备份，并校验完整性，绝不触碰任何硬盘媒体原文件。`
            : ''
        }
      />
    </div>
  );
};

export default DriveManager;
