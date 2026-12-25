import React, { useEffect, useState } from 'react';
import {
  Clock,
  ExternalLink,
  Eye,
  Film,
  FolderOpen,
  Heart,
  Info,
  Layers,
  Play,
  ShieldCheck,
  Sliders,
  Sparkles,
  Star,
} from 'lucide-react';
import {
  apiGet,
  apiSend,
  apiUrl,
  formatBytes,
  isAbortError,
  openExternalMedia,
  parseTimestampSeconds,
  revealInExplorer,
} from '../../api';
import { Badge, Button, Modal, Panel, useToast } from '../ui';
import { VideoPlayer } from '../VideoPlayer';
import type { FilmItem, MediaProbeInfo, PendingTranscodeItem, Scene } from '../../types';

const TEXT_SUB_CODECS = ['subrip', 'srt', 'ass', 'ssa', 'mov_text', 'webvtt', 'text'];

export interface FilmDetailModalProps {
  film: FilmItem | null;
  selectedPlayer: string;
  selectedPlayerName: string;
  onClose: () => void;
  onUpdateCuration: (film: FilmItem, patch: Record<string, unknown>) => Promise<void>;
  onSwitchEdition: (assetId: string) => void;
  onScenesUpdated: (assetId: string, scenes: Scene[]) => void;
  onSendToTranscoder?: (item: PendingTranscodeItem) => void;
  onLibraryChanged?: () => void;
}

const yearSuffix = (y: number | null) => (y ? ` (${y})` : '');

export const FilmDetailModal: React.FC<FilmDetailModalProps> = ({
  film,
  selectedPlayer,
  selectedPlayerName,
  onClose,
  onUpdateCuration,
  onSwitchEdition,
  onScenesUpdated,
  onSendToTranscoder,
  onLibraryChanged,
}) => {
  const toast = useToast();

  const [activeTimestamp, setActiveTimestamp] = useState<string>('00:00:00');
  const [seekTo, setSeekTo] = useState<{ seconds: number; nonce: number } | null>(null);
  const [probeInfo, setProbeInfo] = useState<MediaProbeInfo | null>(null);
  const [probeLoading, setProbeLoading] = useState(false);
  const [indexingSub, setIndexingSub] = useState(false);

  // Reset timeline state when switching films / editions
  useEffect(() => {
    setActiveTimestamp(film?.scenes?.[0]?.timestamp || '00:00:00');
    setSeekTo(null);
  }, [film?.assetId]);

  // Fetch real FFprobe stream specs with AbortController cancellation
  useEffect(() => {
    setProbeInfo(null);
    if (!film?.resourceId) {
      setProbeLoading(false);
      return;
    }
    const controller = new AbortController();
    setProbeLoading(true);
    apiGet<MediaProbeInfo>(
      `/api/media/probe?id=${encodeURIComponent(film.resourceId)}`,
      controller.signal
    )
      .then((data) => {
        if (!controller.signal.aborted) setProbeInfo(data);
      })
      .catch((err) => {
        if (!isAbortError(err)) {
          /* ignore offline probe failure */
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setProbeLoading(false);
      });
    return () => controller.abort();
  }, [film?.resourceId]);

  const launchExternal = async (resId?: string, startSeconds = 0) => {
    if (!resId) return;
    try {
      const res = await openExternalMedia({
        resourceId: resId,
        player: selectedPlayer,
        startSeconds,
      });
      toast.info(`已调用 ${res.player || selectedPlayerName} 播放`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '外置播放器启动失败');
    }
  };

  const handleReveal = async (resId?: string) => {
    if (!resId) return;
    try {
      await revealInExplorer({ resourceId: resId });
      toast.info('已在 Windows 资源管理器中定位文件');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '定位本地文件失败');
    }
  };

  const indexEmbeddedSubtitles = async (streamIndex = 0) => {
    if (!film?.resourceId) return;
    setIndexingSub(true);
    try {
      const res = await apiSend<{ cuesIndexed?: number; scenes?: Scene[] }>(
        'POST',
        '/api/subtitles/index-embedded',
        {
          assetId: film.assetId,
          resourceId: film.resourceId,
          stream: streamIndex,
        }
      );
      if (Array.isArray(res.scenes) && res.scenes.length > 0) {
        onScenesUpdated(film.assetId, res.scenes);
      }
      toast.success(`已从内封字幕轨抽取 ${res.cuesIndexed ?? 0} 条台词并写入 FTS5 台词库`);
      onLibraryChanged?.();
    } catch (err) {
      toast.error(`内封字幕抽取失败: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIndexingSub(false);
    }
  };

  if (!film) return null;

  const canPlay = Boolean(film.playable && film.mediaUrl && film.resourceId);

  const textSubs = (probeInfo?.subtitles || [])
    .map((s, idx) => ({
      streamIndex: idx,
      codec: String(s.codec || '').toLowerCase(),
      label: `${s.title || s.language || `Track ${idx + 1}`} (${s.codec || 'SUB'})`,
    }))
    .filter((s) => TEXT_SUB_CODECS.some((c) => s.codec.includes(c)));

  const embeddedSubtitleTracks = textSubs
    .slice(0, 4)
    .map(({ streamIndex, label }) => ({ streamIndex, label }));

  return (
    <Modal
      open={Boolean(film)}
      onClose={onClose}
      size="2xl"
      icon={<Film className="w-4 h-4" />}
      title={
        <span className="flex items-center gap-2 min-w-0">
          <span className="truncate">
            {film.title}
            {yearSuffix(film.year)}
          </span>
          {film.edition && (
            <Badge tone="accent" size="xs">
              {film.edition}
            </Badge>
          )}
        </span>
      }
      headerActions={
        film.resourceId ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant="primary"
              size="xs"
              leftIcon={<ExternalLink className="w-3.5 h-3.5" />}
              onClick={() => launchExternal(film.resourceId, film.resumeTimeSeconds || 0)}
            >
              用 {selectedPlayerName} 播放
            </Button>
            {onSendToTranscoder && (
              <Button
                variant="secondary"
                size="xs"
                leftIcon={<Sliders className="w-3.5 h-3.5 text-warning" />}
                onClick={() => {
                  onSendToTranscoder({
                    resourceId: film.resourceId!,
                    assetId: film.assetId,
                    title: film.title,
                    presetId: film.playable ? 'p_1080p_hevc' : 'p_remux_mp4',
                  });
                  onClose();
                }}
              >
                {film.playable ? '转码压制' : '无损转 MP4'}
              </Button>
            )}
            <Button
              variant="outline"
              size="xs"
              leftIcon={<FolderOpen className="w-3.5 h-3.5" />}
              onClick={() => handleReveal(film.resourceId)}
            >
              定位文件
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Player, Curation, FFprobe, Kodi NFO */}
        <div className="lg:col-span-8 space-y-4">
          <div className="aspect-video w-full bg-black rounded-xl overflow-hidden relative flex items-center justify-center border border-border-subtle">
            {canPlay ? (
              <VideoPlayer
                mediaUrl={film.mediaUrl!}
                resourceId={film.resourceId!}
                assetId={film.assetId}
                poster={film.poster}
                subtitles={film.subtitles}
                embeddedSubtitles={embeddedSubtitleTracks}
                seekTo={seekTo}
              />
            ) : (
              <>
                {film.poster && (
                  <img
                    src={apiUrl(film.poster)}
                    alt={film.title}
                    className="w-full h-full object-cover brightness-50"
                  />
                )}
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 bg-black/50 space-y-3">
                  <button
                    type="button"
                    aria-label="使用外置播放器播放"
                    onClick={() => launchExternal(film.resourceId, film.resumeTimeSeconds || 0)}
                    className="w-14 h-14 rounded-full bg-accent hover:bg-accent-hover text-accent-ink flex items-center justify-center transition-colors"
                  >
                    <Play className="w-7 h-7 fill-current ml-0.5" />
                  </button>
                  <p className="text-xs text-ink-secondary max-w-md leading-5">
                    {film.mediaUrl
                      ? `${film.container || '当前'} 容器建议使用外置播放器原画直解（上方一键调用 ${selectedPlayerName}），或点击“无损转 MP4”立即在本地无损封装。`
                      : '当前为示例影片 — 在硬盘仓挂载本地影视目录后即可直接播放。'}
                  </p>
                </div>
              </>
            )}
          </div>

          {/* Rating / Favorite / Watched Bar */}
          <Panel
            variant="inset"
            padding="sm"
            className="flex flex-wrap items-center justify-between gap-3 text-xs"
          >
            <div className="flex items-center gap-1.5">
              <span className="text-ink-muted mr-1">我的评分:</span>
              {[1, 2, 3, 4, 5].map((star) => {
                const filled = star <= (film.userRating || 0);
                return (
                  <button
                    key={star}
                    type="button"
                    aria-label={`评为 ${star} 星`}
                    onClick={() =>
                      onUpdateCuration(film, { rating: film.userRating === star ? 0 : star })
                    }
                    className="p-0.5 rounded hover:bg-elevated transition-colors"
                  >
                    <Star
                      className={`w-4 h-4 ${
                        filled ? 'text-warning fill-warning' : 'text-ink-subtle hover:text-warning'
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant={film.favorite ? 'danger' : 'secondary'}
                size="xs"
                leftIcon={<Heart className={`w-3.5 h-3.5 ${film.favorite ? 'fill-current' : ''}`} />}
                onClick={() => onUpdateCuration(film, { favorite: !film.favorite })}
              >
                {film.favorite ? '已收藏' : '收藏'}
              </Button>
              <Button
                variant={film.watched ? 'bio' : 'secondary'}
                size="xs"
                leftIcon={<Eye className="w-3.5 h-3.5" />}
                onClick={() => onUpdateCuration(film, { watched: !film.watched })}
              >
                {film.watched ? '已看完' : '标记已看'}
              </Button>
            </div>
          </Panel>

          {/* Real FFprobe Technical Media Specs */}
          {(probeInfo || probeLoading) && (
            <Panel variant="inset" padding="md" className="space-y-2.5 text-xs">
              <div className="text-[11px] uppercase tracking-wider text-accent font-semibold flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5" aria-hidden="true" />
                FFprobe 实时媒体流规格
              </div>
              {probeLoading ? (
                <div className="text-ink-muted">正在探测视频编码与音轨...</div>
              ) : (
                probeInfo && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px] select-text">
                    <div>
                      <div className="text-ink-muted">时长 / 体积</div>
                      <div className="text-ink-primary font-mono tabular-nums mt-0.5">
                        {probeInfo.durationDisplay || '—'} · {formatBytes(probeInfo.sizeBytes)}
                      </div>
                    </div>
                    <div>
                      <div className="text-ink-muted">视频轨</div>
                      <div className="text-ink-primary font-mono tabular-nums mt-0.5">
                        {probeInfo.video?.[0]
                          ? `${probeInfo.video[0].codec} ${probeInfo.video[0].width}×${probeInfo.video[0].height}${
                              probeInfo.video[0].fps ? ` @${probeInfo.video[0].fps}` : ''
                            }`
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-ink-muted">HDR / 色彩</div>
                      <div className="text-warning font-mono mt-0.5">
                        {probeInfo.video?.[0]?.hdr || probeInfo.video?.[0]?.pixFmt || 'SDR'}
                      </div>
                    </div>
                    <div>
                      <div className="text-ink-muted">音轨 / 内封字幕</div>
                      <div className="text-ink-primary font-mono tabular-nums mt-0.5">
                        {probeInfo.audio?.length || 0} 音轨 ({probeInfo.audio?.[0]?.codec || '—'}) ·{' '}
                        {probeInfo.subtitles?.length || 0} 字幕
                      </div>
                    </div>
                  </div>
                )
              )}
            </Panel>
          )}

          {/* Plot Synopsis & Cast */}
          <Panel variant="inset" padding="md" className="space-y-1.5 text-xs select-text">
            <div className="text-[11px] uppercase tracking-wider text-ink-muted font-semibold">
              Kodi NFO 简介与演职表
            </div>
            <p className="text-ink-secondary leading-relaxed">
              {film.plot || '当前影片目录下未发现 NFO 简介文件。'}
            </p>
            {film.directors?.length ? (
              <div className="text-ink-muted">
                导演: <span className="text-ink-primary">{film.directors.join(', ')}</span>
              </div>
            ) : null}
            {film.actors?.length ? (
              <div className="text-ink-muted">
                主演: <span className="text-ink-primary">{film.actors.join(', ')}</span>
              </div>
            ) : null}
            {film.filename && (
              <div className="text-[11px] text-ink-muted font-mono truncate pt-1">
                {film.folder ? `${film.folder} / ` : ''}
                {film.filename}
              </div>
            )}
          </Panel>
        </div>

        {/* Right: Multi-Edition Switcher + Subtitle Key Scenes */}
        <div className="lg:col-span-4 space-y-4">
          {film.alternateEditions && film.alternateEditions.length > 1 && (
            <Panel variant="accent" padding="sm" className="space-y-2">
              <div className="text-xs font-semibold text-accent flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                同片多版本切换 ({film.alternateEditions.length})
              </div>
              <div className="space-y-1.5">
                {film.alternateEditions.map((ed) => {
                  const isCur = ed.assetId === film.assetId;
                  return (
                    <button
                      key={ed.assetId}
                      type="button"
                      aria-pressed={isCur}
                      onClick={() => onSwitchEdition(ed.assetId)}
                      className={`w-full p-2.5 rounded-lg border text-left text-xs transition-colors ${
                        isCur
                          ? 'bg-accent-tint border-accent-border text-ink-primary font-semibold'
                          : 'bg-inset border-border-subtle text-ink-secondary hover:border-border-strong'
                      }`}
                    >
                      <div className="truncate">
                        {ed.edition} · {ed.quality} {ed.hdr || ''}
                      </div>
                      <div className="text-[11px] text-ink-muted font-mono truncate mt-0.5">
                        {ed.filename}
                      </div>
                    </button>
                  );
                })}
              </div>
            </Panel>
          )}

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-ink-primary flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-warning" aria-hidden="true" />
                字幕关键台词与跳转点 ({film.scenes.length})
              </h3>
              {textSubs.length > 0 && (
                <Button
                  variant="outline"
                  size="xs"
                  loading={indexingSub}
                  title="调用本地 FFmpeg 抽取 MKV/MP4 内封文字字幕并建立 FTS5 全文检索索引"
                  onClick={() => indexEmbeddedSubtitles(textSubs[0].streamIndex)}
                >
                  {indexingSub ? '正在抽取...' : '提取内封字幕至台词库'}
                </Button>
              )}
            </div>

            <div className="space-y-2 max-h-[45vh] overflow-y-auto pr-1">
              {film.scenes.length === 0 && (
                <p className="text-xs text-ink-muted py-2">
                  当前影片旁未检测到外挂 .srt / .ass 字幕文件。
                </p>
              )}
              {film.scenes.map((scene, idx) => {
                const isAct = activeTimestamp === scene.timestamp;
                const seconds = parseTimestampSeconds(scene.timestamp, scene.timestampSeconds);
                return (
                  <button
                    key={`${scene.timestamp}-${idx}`}
                    type="button"
                    onClick={() => {
                      setActiveTimestamp(scene.timestamp);
                      if (canPlay) {
                        setSeekTo({ seconds, nonce: Date.now() });
                      } else if (film.resourceId) {
                        launchExternal(film.resourceId, seconds);
                      }
                    }}
                    className={`w-full text-left p-3 rounded-xl border transition-colors ${
                      isAct
                        ? 'bg-accent-tint border-accent-border'
                        : 'bg-inset border-border-subtle hover:bg-elevated hover:border-border-default'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-mono tabular-nums text-xs font-semibold text-accent flex items-center gap-1">
                        <Clock className="w-3 h-3" aria-hidden="true" /> [{scene.timestamp}]
                      </span>
                      <Badge tone="neutral" size="xs">
                        {scene.mood}
                      </Badge>
                    </div>
                    <div className="text-xs text-ink-primary leading-5">{scene.title}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <Panel variant="inset" padding="sm" className="text-[11px] text-ink-muted flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-bio shrink-0" aria-hidden="true" />
            <span>ADR-001 只读保障：断点进度、评分与流分析均仅缓存于本地 SSD 目录。</span>
          </Panel>
        </div>
      </div>
    </Modal>
  );
};
