import React, { useEffect, useState } from 'react';
import { Music, Pause, Play, SkipBack, SkipForward, X } from 'lucide-react';
import { apiUrl, formatDuration } from '../../api';
import type { AudioProgress, MusicController, NowPlayingMeta } from '../../types';

export interface MiniAudioPlayerProps {
  meta: NowPlayingMeta;
  initialProgress: AudioProgress;
  subscribeProgress: (listener: (progress: AudioProgress) => void) => () => void;
  controllerRef: React.MutableRefObject<MusicController | null>;
  onOpenMusicStudio: () => void;
}

export const MiniAudioPlayer: React.FC<MiniAudioPlayerProps> = ({
  meta,
  initialProgress,
  subscribeProgress,
  controllerRef,
  onOpenMusicStudio,
}) => {
  const [progress, setProgress] = useState<AudioProgress>(initialProgress);

  useEffect(() => {
    // Subscribe to both App-side bridge (compat with legacy onNowPlayingChange) and optional controller pub-sub
    const unsubBridge = subscribeProgress(setProgress);
    const unsubCtrl = controllerRef.current?.subscribeProgress?.(setProgress);
    return () => {
      unsubBridge();
      unsubCtrl?.();
    };
  }, [subscribeProgress, controllerRef, meta.trackTitle]);

  const pct = progress.length > 0 ? Math.min(100, (progress.position / progress.length) * 100) : 0;

  return (
    <div className="h-12 border-t border-border-default bg-shell px-4 flex items-center justify-between gap-4 shrink-0 z-20 select-none">
      <button
        type="button"
        onClick={onOpenMusicStudio}
        className="flex items-center gap-3 min-w-0 text-left hover:opacity-90 transition-opacity"
        title="返回黑胶音乐工坊"
      >
        {meta.cover ? (
          <img
            src={apiUrl(meta.cover)}
            alt={meta.albumTitle}
            className={`w-8 h-8 rounded-full object-cover border border-border-default shrink-0 ${
              meta.isPlaying ? 'animate-spin' : ''
            }`}
            style={{ animationDuration: '6s' }}
          />
        ) : (
          <div className="w-8 h-8 rounded-full bg-elevated border border-border-default flex items-center justify-center shrink-0">
            <Music className="w-4 h-4 text-accent" aria-hidden="true" />
          </div>
        )}
        <div className="min-w-0">
          <div className="text-xs font-semibold text-ink-primary truncate">{meta.trackTitle}</div>
          <div className="text-[11px] text-ink-muted truncate">
            {meta.artist} · {meta.albumTitle}{' '}
            <span className="text-warning font-mono tabular-nums">({meta.format})</span>
          </div>
        </div>
      </button>

      <div className="hidden md:flex flex-1 max-w-sm items-center gap-2.5 text-[11px] font-mono tabular-nums text-ink-muted">
        <span className="w-10 text-right shrink-0">{formatDuration(progress.position)}</span>
        <div className="flex-1 h-1.5 bg-inset border border-border-subtle rounded-full overflow-hidden">
          <div
            className="h-full bg-accent rounded-full transition-[width] duration-150"
            style={{ width: `${pct}%` }}
          />
        </div>
        <span className="w-10 shrink-0">{formatDuration(progress.length)}</span>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => controllerRef.current?.prev()}
          aria-label="上一首"
          title="上一首"
          className="w-7 h-7 rounded-lg bg-surface hover:bg-elevated border border-border-subtle text-ink-secondary hover:text-ink-primary flex items-center justify-center transition-colors"
        >
          <SkipBack className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => controllerRef.current?.togglePlay()}
          aria-label={meta.isPlaying ? '暂停播放' : '继续播放'}
          title={meta.isPlaying ? '暂停' : '播放'}
          className="w-8 h-8 rounded-lg bg-accent hover:bg-accent-hover text-accent-ink flex items-center justify-center transition-colors"
        >
          {meta.isPlaying ? (
            <Pause className="w-3.5 h-3.5 fill-current" />
          ) : (
            <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
          )}
        </button>
        <button
          type="button"
          onClick={() => controllerRef.current?.next()}
          aria-label="下一首"
          title="下一首"
          className="w-7 h-7 rounded-lg bg-surface hover:bg-elevated border border-border-subtle text-ink-secondary hover:text-ink-primary flex items-center justify-center transition-colors"
        >
          <SkipForward className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => controllerRef.current?.stop()}
          aria-label="停止并关闭迷你播放器"
          title="停止并关闭迷你播放器"
          className="w-7 h-7 rounded-lg bg-surface hover:bg-danger-tint border border-border-subtle hover:border-danger-border text-ink-muted hover:text-danger flex items-center justify-center ml-1 transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
