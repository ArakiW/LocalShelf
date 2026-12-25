import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { API_BASE, apiGet, apiSend, apiUrl, isAbortError } from '../api';
import type { EmbeddedSubtitleTrack, SubtitleTrack } from '../types';

export type { SubtitleTrack, EmbeddedSubtitleTrack };

interface Props {
  mediaUrl: string;
  resourceId: string;
  assetId: string;
  poster?: string | null;
  subtitles?: SubtitleTrack[];
  embeddedSubtitles?: EmbeddedSubtitleTrack[];
  /** When set (seconds), the player seeks there and starts playing. */
  seekTo?: { seconds: number; nonce: number } | null;
}

/** Built-in HTML5 player with resume position and sidecar + embedded MKV/MP4 VTT subtitle tracks. */
export const VideoPlayer: React.FC<Props> = ({
  mediaUrl,
  resourceId,
  assetId,
  poster,
  subtitles = [],
  embeddedSubtitles = [],
  seekTo,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const lastSavedAtRef = useRef(0);
  const playbackSnapshotRef = useRef<{
    resourceId: string;
    assetId: string;
    currentTime: number;
    duration: number;
  }>({ resourceId, assetId, currentTime: 0, duration: 0 });
  const seekToRef = useRef(seekTo);
  seekToRef.current = seekTo;

  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [mediaUrl]);

  const persistResume = (
    snapshot: { resourceId: string; assetId: string; currentTime: number; duration: number },
    force = false
  ) => {
    if (!snapshot.resourceId || !Number.isFinite(snapshot.currentTime)) return;
    const now = Date.now();
    if (!force && now - lastSavedAtRef.current < 5000) return;
    lastSavedAtRef.current = now;
    const resumeTimeSeconds =
      snapshot.duration > 0 && snapshot.currentTime > snapshot.duration - 10
        ? 0
        : snapshot.currentTime;
    apiSend('POST', '/api/playback/state', {
      resourceId: snapshot.resourceId,
      assetId: snapshot.assetId,
      resumeTimeSeconds,
    }).catch(() => {});
  };

  // Sync live snapshot and flush previous resource's resume time cleanly on resource change or unmount
  useEffect(() => {
    playbackSnapshotRef.current = {
      resourceId,
      assetId,
      currentTime: 0,
      duration: 0,
    };
    return () => {
      const snap = playbackSnapshotRef.current;
      if (snap.currentTime > 0 || snap.duration > 0) {
        persistResume(snap, true);
      }
    };
  }, [resourceId, assetId]);

  // Restore saved resume position for this resource with proper abort + listener cleanup
  useEffect(() => {
    const controller = new AbortController();
    let attachedEl: HTMLVideoElement | null = null;
    let attachedHandler: (() => void) | null = null;

    apiGet<{ resumeTimeSeconds: number }>(
      `/api/playback/state?resource_id=${encodeURIComponent(resourceId)}`,
      controller.signal
    )
      .then((st) => {
        const el = videoRef.current;
        if (controller.signal.aborted || !el || !st.resumeTimeSeconds || seekToRef.current) return;
        const apply = () => {
          if (st.resumeTimeSeconds < (el.duration || Infinity) - 5) {
            el.currentTime = st.resumeTimeSeconds;
          }
        };
        if (el.readyState >= 1) {
          apply();
        } else {
          attachedEl = el;
          attachedHandler = apply;
          el.addEventListener('loadedmetadata', apply, { once: true });
        }
      })
      .catch((err) => {
        if (!isAbortError(err)) {
          /* ignore offline resume lookup */
        }
      });

    return () => {
      controller.abort();
      if (attachedEl && attachedHandler) {
        attachedEl.removeEventListener('loadedmetadata', attachedHandler);
      }
    };
  }, [resourceId]);

  // Handle explicit seek requests (e.g. clicking a subtitle cue timestamp) with listener cleanup
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !seekTo) return;
    const go = () => {
      el.currentTime = seekTo.seconds;
      el.play().catch(() => {});
    };
    if (el.readyState >= 1) {
      go();
      return undefined;
    }
    el.addEventListener('loadedmetadata', go, { once: true });
    return () => {
      el.removeEventListener('loadedmetadata', go);
    };
  }, [seekTo?.nonce, seekTo?.seconds]);

  const handleTimeUpdate = () => {
    const el = videoRef.current;
    if (!el) return;
    playbackSnapshotRef.current = {
      resourceId,
      assetId,
      currentTime: el.currentTime,
      duration: Number.isFinite(el.duration) ? el.duration : 0,
    };
    persistResume(playbackSnapshotRef.current, false);
  };

  const handlePause = () => {
    const el = videoRef.current;
    if (!el) return;
    playbackSnapshotRef.current = {
      resourceId,
      assetId,
      currentTime: el.currentTime,
      duration: Number.isFinite(el.duration) ? el.duration : 0,
    };
    persistResume(playbackSnapshotRef.current, true);
  };

  if (failed) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center text-center p-6 gap-2.5 bg-inset">
        <AlertCircle className="w-7 h-7 text-warning" aria-hidden="true" />
        <p className="text-xs text-ink-secondary max-w-md leading-5">
          当前文件的视频或音频编码暂不支持内置浏览器解码，请点击上方按钮使用 mpv、PotPlayer 或 VLC 等外置播放器直解。
        </p>
      </div>
    );
  }

  return (
    <video
      ref={videoRef}
      src={apiUrl(mediaUrl)}
      poster={poster ? apiUrl(poster) : undefined}
      controls
      crossOrigin="anonymous"
      className="w-full h-full bg-black"
      onTimeUpdate={handleTimeUpdate}
      onPause={handlePause}
      onError={() => setFailed(true)}
    >
      {subtitles.map((s, i) => (
        <track
          key={s.resourceId}
          kind="subtitles"
          label={s.filename}
          src={`${API_BASE}/api/subtitles.vtt?id=${encodeURIComponent(s.resourceId)}`}
          default={i === 0}
        />
      ))}
      {embeddedSubtitles.map((es, i) => (
        <track
          key={`emb_${es.streamIndex}`}
          kind="subtitles"
          label={`[内封] ${es.label}`}
          src={`${API_BASE}/api/subtitles/embedded.vtt?id=${encodeURIComponent(resourceId)}&stream=${es.streamIndex}`}
          default={subtitles.length === 0 && i === 0}
        />
      ))}
    </video>
  );
};
