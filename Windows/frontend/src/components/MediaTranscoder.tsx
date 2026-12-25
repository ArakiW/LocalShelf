import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Cpu,
  Film,
  FolderOpen,
  Play,
  ShieldCheck,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  apiGet,
  apiSend,
  buildQuery,
  formatBytes,
  isAbortError,
  revealInExplorer,
} from '../api';
import { Badge, Button, EmptyState, Panel, SearchInput, StudioHeader, useToast } from './ui';
import type {
  FilmItem,
  PendingTranscodeItem,
  TranscodeCapabilities,
  TranscodeJob,
  TranscodePreset,
} from '../types';

interface Props {
  presets?: TranscodePreset[];
  pendingItem?: PendingTranscodeItem | null;
  onClearPending?: () => void;
}

export const MediaTranscoder: React.FC<Props> = ({ pendingItem, onClearPending }) => {
  const toast = useToast();

  const [caps, setCaps] = useState<TranscodeCapabilities | null>(null);
  const [presets, setPresets] = useState<TranscodePreset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState<string>('p_remux_mp4');
  const [jobs, setJobs] = useState<TranscodeJob[]>([]);
  const [sourceQuery, setSourceQuery] = useState('');
  const [libraryVideos, setLibraryVideos] = useState<FilmItem[]>([]);
  const [selectedVideo, setSelectedVideo] = useState<{
    resourceId?: string;
    assetId?: string;
    sourcePath?: string;
    title: string;
  } | null>(null);
  const [customPath, setCustomPath] = useState('');
  const [outputDir, setOutputDir] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Zero dependency on selectedPresetId -> clicking preset cards triggers ZERO redundant refetches!
  const loadAll = useCallback((signal?: AbortSignal) => {
    apiGet<TranscodeCapabilities>('/api/transcode/capabilities', signal)
      .then((d) => !signal?.aborted && setCaps(d))
      .catch(() => {});

    apiGet<TranscodePreset[]>('/api/transcode/presets', signal)
      .then((list) => {
        if (signal?.aborted) return;
        const safe = Array.isArray(list) ? list : [];
        setPresets(safe);
        setSelectedPresetId((cur) =>
          cur && safe.some((p) => p.id === cur) ? cur : safe[0]?.id || 'p_remux_mp4'
        );
      })
      .catch(() => {});

    apiGet<TranscodeJob[]>('/api/transcode/jobs', signal)
      .then((list) => !signal?.aborted && setJobs(Array.isArray(list) ? list : []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadAll(controller.signal);
    return () => controller.abort();
  }, [loadAll]);

  // Accept deep-link from Cinema Rail ("无损转 MP4" / "转码压制")
  useEffect(() => {
    if (!pendingItem) return;
    setSelectedVideo({
      resourceId: pendingItem.resourceId,
      assetId: pendingItem.assetId,
      title: pendingItem.title,
    });
    if (pendingItem.presetId) setSelectedPresetId(pendingItem.presetId);
    onClearPending?.();
  }, [pendingItem, onClearPending]);

  // Search indexed library films for quick picking (abort-safe)
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      apiGet<{ items?: FilmItem[] }>(
        `/api/films${buildQuery({ q: sourceQuery, page: 1, pageSize: 12 })}`,
        controller.signal
      )
        .then((res) => {
          if (controller.signal.aborted) return;
          setLibraryVideos((res.items || []).filter((f) => Boolean(f.resourceId)));
        })
        .catch((err) => {
          if (!isAbortError(err)) {
            /* ignore transient offline */
          }
        });
    }, 150);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [sourceQuery]);

  // Poll job queue at 1s ONLY while a job is queued or transcoding
  const hasActive = jobs.some((j) => j.status === 'transcoding' || j.status === 'queued');
  useEffect(() => {
    if (!hasActive) return;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      apiGet<TranscodeJob[]>('/api/transcode/jobs', controller.signal)
        .then((list) => !controller.signal.aborted && setJobs(Array.isArray(list) ? list : []))
        .catch(() => {});
    }, 1000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [hasActive]);

  const startTranscode = async () => {
    const body: Record<string, unknown> = {
      presetId: selectedPresetId,
      outputDir: outputDir.trim() || undefined,
    };
    if (selectedVideo?.resourceId) {
      body.resourceId = selectedVideo.resourceId;
      body.assetId = selectedVideo.assetId;
      body.title = selectedVideo.title;
    } else if (customPath.trim()) {
      body.sourcePath = customPath.trim();
    } else {
      toast.warning('请先从下方选择一部媒体库影片，或输入/选取本地视频文件路径。');
      return;
    }

    setSubmitting(true);
    try {
      await apiSend<TranscodeJob>('POST', '/api/transcode/jobs', body);
      setCustomPath('');
      const updated = await apiGet<TranscodeJob[]>('/api/transcode/jobs');
      setJobs(Array.isArray(updated) ? updated : []);
      toast.success('已加入本地 FFmpeg 硬件转码队列');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '提交转码任务失败');
    } finally {
      setSubmitting(false);
    }
  };

  const pickLocalVideo = async () => {
    if (!window.electronAPI?.selectVideo) {
      toast.info('浏览器模式下请直接选择下方图库影片，或在输入框粘贴本地路径。');
      return;
    }
    const p = await window.electronAPI.selectVideo();
    if (p) {
      setSelectedVideo(null);
      setCustomPath(p);
    }
  };

  const cancelJob = async (id: string) => {
    try {
      await apiSend('POST', '/api/transcode/jobs/cancel', { id });
      toast.info('已请求停止转码任务');
      loadAll();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '取消任务失败');
    }
  };

  const deleteJob = async (id: string) => {
    try {
      await apiSend('DELETE', `/api/transcode/jobs?id=${encodeURIComponent(id)}`);
      loadAll();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '删除任务记录失败');
    }
  };

  const handleReveal = async (p: string) => {
    try {
      await revealInExplorer({ path: p });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '无法在资源管理器中定位路径');
    }
  };

  return (
    <div className="space-y-5">
      <StudioHeader
        icon={Sliders}
        title="FFmpeg 硬件转码与无损封装"
        subtitleEn="Hardware Transcoder"
        description="真实本地 FFmpeg 流水线 · 自动探测 NVENC / QSV / AMF GPU 编码器 · ADR-001 严禁改写源文件，仅输出至安全导出目录"
        actions={
          <>
            <Badge
              tone={caps?.ffmpegAvailable ? 'accent' : 'danger'}
              mono
              icon={<Cpu className="w-3.5 h-3.5" />}
            >
              {caps?.ffmpegAvailable
                ? `加速引擎: ${caps.gpuBackend} (${caps.hevcEncoder})`
                : 'FFmpeg 未检测到'}
            </Badge>
            {caps?.exportDir && (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<FolderOpen className="w-3.5 h-3.5 text-accent" />}
                onClick={() => void handleReveal(caps.exportDir)}
              >
                打开导出目录
              </Button>
            )}
          </>
        }
      />

      {/* Source Media Selection */}
      <Panel
        variant="surface"
        padding="md"
        title="选择待转码视频源"
        subtitle="从已索引影片库快速点选，或指定任意本地视频文件路径"
        icon={<Film className="w-4 h-4 text-accent" aria-hidden="true" />}
        headerRight={
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              value={sourceQuery}
              onChange={setSourceQuery}
              placeholder="检索影片名或文件名..."
              className="w-52"
            />
            <input
              value={customPath}
              onChange={(e) => {
                setCustomPath(e.target.value);
                setSelectedVideo(null);
              }}
              aria-label="自定义本地视频路径"
              placeholder="或粘贴路径: D:\Videos\movie.mkv"
              className="h-8 px-2.5 rounded-lg bg-inset border border-border-default text-xs text-ink-primary placeholder:text-ink-muted font-mono w-60"
            />
            {window.electronAPI?.selectVideo && (
              <Button variant="secondary" size="sm" onClick={() => void pickLocalVideo()}>
                浏览文件…
              </Button>
            )}
          </div>
        }
      >
        <div className="space-y-3">
          {selectedVideo && (
            <div className="px-3.5 py-2 rounded-lg bg-accent-tint border border-accent-border text-xs flex items-center justify-between gap-2">
              <span className="text-ink-primary font-medium truncate">
                已选源文件: <span className="text-accent font-semibold">{selectedVideo.title}</span>
              </span>
              <Button
                variant="ghost"
                size="xs"
                iconOnly
                aria-label="取消选择源文件"
                onClick={() => setSelectedVideo(null)}
                leftIcon={<X className="w-3.5 h-3.5" />}
              />
            </div>
          )}

          {libraryVideos.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 max-h-44 overflow-y-auto pr-1">
              {libraryVideos.map((v) => {
                const active = selectedVideo?.resourceId === v.resourceId;
                return (
                  <button
                    key={v.assetId}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setSelectedVideo({
                        resourceId: v.resourceId,
                        assetId: v.assetId,
                        title: v.title,
                      });
                      setCustomPath('');
                    }}
                    className={`p-2.5 rounded-lg border text-left text-xs transition-colors duration-150 ease-studio ${
                      active
                        ? 'bg-accent-tint border-accent-border text-ink-primary'
                        : 'bg-inset border-border-subtle text-ink-secondary hover:bg-elevated/60 hover:border-border-default'
                    }`}
                  >
                    <div className="font-semibold text-ink-primary truncate">{v.title}</div>
                    <div className="text-[11px] text-ink-muted font-mono tabular-nums truncate mt-0.5">
                      {v.container} · {formatBytes(v.sizeBytes)} · {v.quality}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-ink-muted">
              当前索引库暂无匹配影片，可直接在上方粘贴或浏览本地视频文件。
            </p>
          )}
        </div>
      </Panel>

      {/* Hardware Preset Selector */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-ink-muted">
          <Sparkles className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
          <span>转码预设方案</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {presets.map((preset) => {
            const isSelected = preset.id === selectedPresetId;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setSelectedPresetId(preset.id)}
                className={`p-3.5 rounded-xl border text-left transition-colors duration-150 ease-studio flex flex-col justify-between gap-3 ${
                  isSelected
                    ? 'bg-accent-tint border-accent-border'
                    : 'bg-surface border-border-subtle hover:bg-elevated/70 hover:border-border-default'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-1.5">
                    <span className="text-xs font-semibold text-ink-primary leading-snug">
                      {preset.name.split('(')[0].trim()}
                    </span>
                    <Badge tone={isSelected ? 'accent' : 'neutral'} size="xs" mono>
                      {preset.container?.toUpperCase() || preset.codec}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-ink-muted leading-relaxed">
                    {preset.description || preset.name}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-1 text-[11px] font-mono tabular-nums border-t border-border-subtle pt-2 text-ink-muted">
                  <span className="text-bio font-semibold truncate">{preset.savings}</span>
                  <span className="shrink-0">{preset.accel}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Output Dir + Queue */}
      <Panel
        variant="surface"
        padding="md"
        title={`转码任务队列 (${jobs.length})`}
        icon={<Clock className="w-4 h-4 text-accent" aria-hidden="true" />}
        subtitle={
          <span className="inline-flex items-center gap-1 text-bio">
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            输出目录与只读源库严格物理隔离
          </span>
        }
        headerRight={
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={outputDir}
              onChange={(e) => setOutputDir(e.target.value)}
              aria-label="自定义安全导出目录"
              placeholder={`默认输出: ${caps?.exportDir || 'LocalShelfCatalog\\exports'}`}
              className="h-8 px-2.5 rounded-lg bg-inset border border-border-default text-xs text-ink-primary placeholder:text-ink-muted font-mono w-72"
            />
            <Button
              variant="primary"
              size="sm"
              loading={submitting}
              disabled={!caps?.ffmpegAvailable}
              leftIcon={<Play className="w-3.5 h-3.5 fill-current" />}
              onClick={() => void startTranscode()}
            >
              加入转码队列
            </Button>
          </div>
        }
      >
        {jobs.length === 0 ? (
          <EmptyState
            compact
            icon={<Sliders className="w-5 h-5" />}
            title="转码任务队列为空"
            description="选择上方视频源与硬件预设方案，点击“加入转码队列”即可开始本地 GPU 加速转码或无损封装。"
          />
        ) : (
          <div className="space-y-3">
            {jobs.map((job) => {
              const savingsPct =
                job.status === 'completed' && job.sourceBytes > 0 && job.outputBytes > 0
                  ? Math.round((1 - job.outputBytes / job.sourceBytes) * 100)
                  : null;

              return (
                <div
                  key={job.id}
                  className="p-3.5 rounded-xl bg-inset border border-border-subtle space-y-2.5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="text-xs font-semibold text-ink-primary flex items-center gap-2 flex-wrap">
                        <span className="truncate">{job.title}</span>
                        {job.status === 'completed' && (
                          <Badge tone="bio" size="xs" icon={<CheckCircle2 className="w-3 h-3" />}>
                            已完成
                          </Badge>
                        )}
                        {job.status === 'transcoding' && (
                          <Badge
                            tone="accent"
                            size="xs"
                            mono
                            icon={<Cpu className="w-3 h-3 animate-pulse" />}
                          >
                            转码中 {job.fps ? `${job.fps} FPS` : ''} {job.speed}
                          </Badge>
                        )}
                        {job.status === 'queued' && (
                          <Badge tone="neutral" size="xs">
                            排队中
                          </Badge>
                        )}
                        {job.status === 'failed' && (
                          <Badge tone="danger" size="xs">
                            失败
                          </Badge>
                        )}
                        {job.status === 'cancelled' && (
                          <Badge tone="neutral" size="xs">
                            已取消
                          </Badge>
                        )}
                      </div>

                      <div className="text-[11px] text-ink-secondary tabular-nums truncate">
                        预设: {job.presetName} · 原始 {formatBytes(job.sourceBytes)}
                        {job.outputBytes > 0 ? ` → 输出 ${formatBytes(job.outputBytes)}` : ''}
                        {savingsPct !== null
                          ? ` (${savingsPct >= 0 ? `节省 ${savingsPct}%` : `+${Math.abs(savingsPct)}%`})`
                          : ''}
                      </div>

                      <div className="text-[11px] text-ink-muted font-mono truncate">
                        {job.outputPath}
                      </div>

                      {job.error && (
                        <div className="text-[11px] text-danger">{job.error}</div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0 text-[11px] font-mono tabular-nums text-ink-muted">
                      <span>
                        {job.status === 'transcoding'
                          ? `${job.progress.toFixed(0)}% · 剩余 ${job.eta}`
                          : job.eta}
                      </span>

                      {(job.status === 'transcoding' || job.status === 'queued') && (
                        <Button
                          variant="danger"
                          size="xs"
                          leftIcon={<Square className="w-3 h-3" />}
                          onClick={() => void cancelJob(job.id)}
                        >
                          取消
                        </Button>
                      )}

                      {job.status === 'completed' && (
                        <Button
                          variant="secondary"
                          size="xs"
                          leftIcon={<FolderOpen className="w-3 h-3 text-accent" />}
                          onClick={() => void handleReveal(job.outputPath)}
                        >
                          定位输出
                        </Button>
                      )}

                      {job.status !== 'transcoding' && (
                        <Button
                          variant="ghost"
                          size="xs"
                          iconOnly
                          aria-label={`删除任务记录 ${job.title}`}
                          title="删除记录"
                          onClick={() => void deleteJob(job.id)}
                          leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                        />
                      )}
                    </div>
                  </div>

                  <div className="w-full bg-elevated h-1.5 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-[width] duration-300 ${
                        job.status === 'completed'
                          ? 'bg-bio'
                          : job.status === 'failed'
                            ? 'bg-danger'
                            : 'bg-accent'
                      }`}
                      style={{ width: `${Math.max(0, Math.min(100, job.progress))}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Panel>
    </div>
  );
};

export default MediaTranscoder;
