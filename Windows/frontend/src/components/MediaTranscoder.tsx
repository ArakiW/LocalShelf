import React, { useCallback, useEffect, useState } from 'react';
import {
  Sliders, Cpu, Play, CheckCircle2, Clock, Sparkles, AlertCircle,
  Square, Trash2, FolderOpen, Search, Film, ShieldCheck, RefreshCw, X,
} from 'lucide-react';
import { apiGet, apiSend, buildQuery, formatBytes } from '../api';

interface TranscodePreset {
  id: string;
  name: string;
  description?: string;
  codec: string;
  container?: string;
  bitrate: string;
  savings: string;
  accel: string;
}

interface TranscodeJob {
  id: string;
  title: string;
  sourcePath: string;
  outputPath: string;
  presetId: string;
  presetName: string;
  status: 'queued' | 'transcoding' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  fps: number;
  speed: string;
  eta: string;
  sourceBytes: number;
  outputBytes: number;
  error?: string | null;
  createdDate?: number;
}

interface Capabilities {
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  h264Encoder: string;
  hevcEncoder: string;
  av1Encoder: string;
  gpuBackend: string;
  exportDir: string;
  probed: boolean;
}

interface Props {
  presets?: TranscodePreset[];
  pendingItem?: { resourceId: string; assetId: string; title: string; presetId?: string } | null;
  onClearPending?: () => void;
}

export const MediaTranscoder: React.FC<Props> = ({ pendingItem, onClearPending }) => {
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [presets, setPresets] = useState<TranscodePreset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState<string>('p_remux_mp4');
  const [jobs, setJobs] = useState<TranscodeJob[]>([]);
  const [sourceQuery, setSourceQuery] = useState('');
  const [libraryVideos, setLibraryVideos] = useState<any[]>([]);
  const [selectedVideo, setSelectedVideo] = useState<{ resourceId?: string; assetId?: string; sourcePath?: string; title: string } | null>(null);
  const [customPath, setCustomPath] = useState('');
  const [outputDir, setOutputDir] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(() => {
    apiGet<Capabilities>('/api/transcode/capabilities').then(setCaps).catch(() => {});
    apiGet<TranscodePreset[]>('/api/transcode/presets').then((list) => {
      setPresets(list);
      if (list.length && !list.some((p) => p.id === selectedPresetId)) setSelectedPresetId(list[0].id);
    }).catch(() => {});
    apiGet<TranscodeJob[]>('/api/transcode/jobs').then(setJobs).catch(() => {});
  }, [selectedPresetId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Accept deep-link from Cinema Rail ("无损转 MP4" / "转码压制")
  useEffect(() => {
    if (pendingItem) {
      setSelectedVideo({
        resourceId: pendingItem.resourceId,
        assetId: pendingItem.assetId,
        title: pendingItem.title,
      });
      if (pendingItem.presetId) setSelectedPresetId(pendingItem.presetId);
      onClearPending?.();
    }
  }, [pendingItem, onClearPending]);

  // Search library films for quick picking
  useEffect(() => {
    const t = setTimeout(() => {
      apiGet<any>(`/api/films${buildQuery({ q: sourceQuery, page: 1, pageSize: 12 })}`)
        .then((res) => setLibraryVideos((res.items || []).filter((f: any) => f.resourceId)))
        .catch(() => {});
    }, 150);
    return () => clearTimeout(t);
  }, [sourceQuery]);

  // Poll job queue while any job is active
  const hasActive = jobs.some((j) => j.status === 'transcoding' || j.status === 'queued');
  useEffect(() => {
    if (!hasActive) return;
    const timer = setInterval(() => {
      apiGet<TranscodeJob[]>('/api/transcode/jobs').then(setJobs).catch(() => {});
    }, 1000);
    return () => clearInterval(timer);
  }, [hasActive]);

  const startTranscode = async () => {
    setError(null);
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
      setError('请先从下方选择一部媒体库影片，或输入/选取本地视频文件路径。');
      return;
    }

    setSubmitting(true);
    try {
      await apiSend<TranscodeJob>('POST', '/api/transcode/jobs', body);
      setCustomPath('');
      const updated = await apiGet<TranscodeJob[]>('/api/transcode/jobs');
      setJobs(updated);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSubmitting(false);
    }
  };

  const pickLocalVideo = async () => {
    if (!window.electronAPI?.selectVideo) {
      setError('浏览器模式下请直接选择下方图库影片，或在输入框粘贴本地路径。');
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
      loadAll();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const deleteJob = async (id: string) => {
    try {
      await apiSend('DELETE', `/api/transcode/jobs?id=${encodeURIComponent(id)}`);
      loadAll();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const revealPath = async (p: string) => {
    try {
      await apiSend('POST', '/api/system/reveal', { path: p });
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Sliders className="w-6 h-6 text-orange-400" />
            <h2 className="text-xl font-bold text-white tracking-tight">硬件格式转码与无损封装工坊 (FFmpeg Hardware Transcoder)</h2>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            真实本地 FFmpeg 流水线 · 自动探测 NVENC / QSV / AMF GPU 编码器 · ADR-001 严禁改写源文件，仅输出到安全导出目录
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className={`px-3 py-1 rounded-full text-[11px] font-semibold border flex items-center gap-1.5 ${
            caps?.ffmpegAvailable
              ? 'bg-orange-500/10 text-orange-300 border-orange-500/30'
              : 'bg-rose-500/10 text-rose-300 border-rose-500/30'
          }`}>
            <Cpu className="w-3.5 h-3.5" />
            {caps?.ffmpegAvailable
              ? `加速引擎: ${caps.gpuBackend} (${caps.hevcEncoder})`
              : 'FFmpeg 未检测到'}
          </span>
          {caps?.exportDir && (
            <button
              onClick={() => revealPath(caps.exportDir)}
              className="px-3 py-1 rounded-full text-[11px] bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1.5"
            >
              <FolderOpen className="w-3.5 h-3.5 text-sky-400" /> 打开导出目录
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="px-4 py-3 rounded-xl bg-rose-950/40 border border-rose-500/30 text-xs text-rose-300 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2"><AlertCircle className="w-4 h-4 shrink-0" />{error}</span>
          <button onClick={() => setError(null)}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* Step 1: Select Source Media */}
      <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
            <Film className="w-4 h-4 text-sky-400" />
            1. 选择待转码视频源（从已索引库选取，或指定本地文件路径）
          </h3>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2" />
              <input
                value={sourceQuery}
                onChange={(e) => setSourceQuery(e.target.value)}
                placeholder="检索影片名或文件名..."
                className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-white w-56 select-text"
              />
            </div>
            <input
              value={customPath}
              onChange={(e) => { setCustomPath(e.target.value); setSelectedVideo(null); }}
              placeholder="或粘贴路径: D:\Videos\movie.mkv"
              className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-white font-mono w-64 select-text"
            />
            {window.electronAPI?.selectVideo && (
              <button onClick={pickLocalVideo} className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200">
                浏览文件…
              </button>
            )}
          </div>
        </div>

        {selectedVideo && (
          <div className="px-3.5 py-2.5 rounded-xl bg-sky-950/30 border border-sky-500/40 text-xs flex items-center justify-between">
            <span className="text-sky-200 font-semibold truncate">已选源文件: {selectedVideo.title}</span>
            <button onClick={() => setSelectedVideo(null)} className="text-slate-400 hover:text-white ml-2">取消</button>
          </div>
        )}

        {libraryVideos.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 max-h-40 overflow-y-auto pr-1">
            {libraryVideos.map((v) => {
              const active = selectedVideo?.resourceId === v.resourceId;
              return (
                <button
                  key={v.assetId}
                  onClick={() => {
                    setSelectedVideo({ resourceId: v.resourceId, assetId: v.assetId, title: v.title });
                    setCustomPath('');
                  }}
                  className={`p-2.5 rounded-xl border text-left text-xs transition-colors ${
                    active ? 'bg-sky-500/15 border-sky-400 text-white' : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="font-semibold truncate">{v.title}</div>
                  <div className="text-[10px] text-slate-500 font-mono truncate">
                    {v.container} · {formatBytes(v.sizeBytes)} · {v.quality}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Step 2: Preset Selector */}
      <div className="space-y-3">
        <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
          <Sparkles className="w-4 h-4 text-orange-400" />
          2. 选择转码预设 (Hardware Presets)
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {presets.map((preset) => {
            const isSelected = preset.id === selectedPresetId;
            return (
              <div
                key={preset.id}
                onClick={() => setSelectedPresetId(preset.id)}
                className={`p-4 rounded-2xl border cursor-pointer transition-all flex flex-col justify-between ${
                  isSelected
                    ? 'bg-slate-900 border-orange-500/70 shadow-lg shadow-orange-500/10'
                    : 'bg-slate-900/40 border-slate-800/80 hover:bg-slate-900/80 hover:border-slate-700'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1.5">
                    <span className="text-xs font-bold text-white leading-snug">{preset.name.split('(')[0]}</span>
                    <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-orange-500/10 text-orange-400 border border-orange-500/20 shrink-0">
                      {preset.container?.toUpperCase() || preset.codec}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed mb-3">{preset.description || preset.name}</p>
                </div>

                <div className="flex items-center justify-between text-[10px] font-mono border-t border-slate-800/80 pt-2 text-slate-400">
                  <span className="text-emerald-400 font-bold truncate">{preset.savings}</span>
                  <span className="shrink-0 ml-1">{preset.accel}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Step 3: Output Dir + Launch + Active Jobs Queue */}
      <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5 shadow-2xl space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-orange-400" />
            <h4 className="text-sm font-bold text-white">转码任务队列 ({jobs.length})</h4>
            <span className="text-[11px] text-emerald-400 flex items-center gap-1 ml-2">
              <ShieldCheck className="w-3.5 h-3.5" /> 输出目录隔离于只读源库
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              value={outputDir}
              onChange={(e) => setOutputDir(e.target.value)}
              placeholder={`默认输出: ${caps?.exportDir || 'LocalShelfCatalog\\exports'}`}
              className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white font-mono w-72 select-text"
            />
            <button
              onClick={startTranscode}
              disabled={submitting || !caps?.ffmpegAvailable}
              className="px-4 py-1.5 rounded-xl bg-orange-500 hover:bg-orange-400 text-black font-bold text-xs transition-colors flex items-center gap-1.5 disabled:opacity-50"
            >
              {submitting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5 fill-black" />}
              加入转码队列
            </button>
          </div>
        </div>

        {jobs.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            队列为空。选择上方影片和预设，点击“加入转码队列”即可开始真实 FFmpeg 硬件转码或无损封装。
          </div>
        ) : (
          <div className="space-y-3">
            {jobs.map((job) => {
              const savingsPct =
                job.status === 'completed' && job.sourceBytes > 0 && job.outputBytes > 0
                  ? Math.round((1 - job.outputBytes / job.sourceBytes) * 100)
                  : null;
              return (
                <div key={job.id} className="p-4 rounded-xl bg-slate-950/70 border border-slate-800/80 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white flex items-center gap-2 flex-wrap">
                        <span className="truncate">{job.title}</span>
                        {job.status === 'completed' && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" /> 已完成
                          </span>
                        )}
                        {job.status === 'transcoding' && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] bg-orange-500/20 text-orange-400 border border-orange-500/30 flex items-center gap-1 animate-pulse">
                            <Cpu className="w-3 h-3" /> 转码中 {job.fps ? `(${job.fps} FPS)` : ''} {job.speed}
                          </span>
                        )}
                        {job.status === 'queued' && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] bg-slate-800 text-slate-300">排队中</span>
                        )}
                        {job.status === 'failed' && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] bg-rose-500/20 text-rose-400">失败</span>
                        )}
                        {job.status === 'cancelled' && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] bg-slate-800 text-slate-400">已取消</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                        预设: {job.presetName} · 原始 {formatBytes(job.sourceBytes)}
                        {job.outputBytes > 0 ? ` → 输出 ${formatBytes(job.outputBytes)}` : ''}
                        {savingsPct !== null ? ` (${savingsPct >= 0 ? `节省 ${savingsPct}%` : `+${Math.abs(savingsPct)}%`})` : ''}
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono truncate">{job.outputPath}</div>
                      {job.error && <div className="text-[11px] text-rose-400 mt-1">{job.error}</div>}
                    </div>

                    <div className="flex items-center gap-2 shrink-0 text-[11px] font-mono text-slate-400">
                      <span>{job.status === 'transcoding' ? `剩余 ${job.eta}` : job.eta}</span>
                      {(job.status === 'transcoding' || job.status === 'queued') && (
                        <button
                          onClick={() => cancelJob(job.id)}
                          className="px-2.5 py-1 rounded-lg bg-rose-900/50 hover:bg-rose-800 text-rose-200 flex items-center gap-1"
                        >
                          <Square className="w-3 h-3" /> 取消
                        </button>
                      )}
                      {job.status === 'completed' && (
                        <button
                          onClick={() => revealPath(job.outputPath)}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 flex items-center gap-1"
                        >
                          <FolderOpen className="w-3 h-3" /> 定位输出
                        </button>
                      )}
                      {job.status !== 'transcoding' && (
                        <button
                          onClick={() => deleteJob(job.id)}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/50 text-slate-400 hover:text-rose-300"
                          title="删除记录"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="w-full bg-slate-800 h-2 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        job.status === 'completed'
                          ? 'bg-emerald-400'
                          : job.status === 'failed'
                          ? 'bg-rose-500'
                          : 'bg-gradient-to-r from-orange-400 to-amber-300'
                      }`}
                      style={{ width: `${job.progress}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
export default MediaTranscoder;
