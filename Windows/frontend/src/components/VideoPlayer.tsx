import React, { useEffect, useRef, useState } from 'react';
import { API_BASE, apiGet, apiSend, apiUrl } from '../api';

export interface SubtitleTrack {
  resourceId: string;
  filename: string;
  format: string;
}

export interface EmbeddedSubtitleTrack {
  streamIndex: number;
  label: string;
}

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
  mediaUrl, resourceId, assetId, poster, subtitles = [], embeddedSubtitles = [], seekTo,
}) => {
  const ref = useRef<HTMLVideoElement>(null);
  const lastSaved = useRef(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => setFailed(false), [mediaUrl]);

  // Restore the saved resume position for this resource
  useEffect(() => {
    let cancelled = false;
    apiGet<{ resumeTimeSeconds: number }>(`/api/playback/state?resource_id=${encodeURIComponent(resourceId)}`)
      .then((st) => {
        const el = ref.current;
        if (cancelled || !el || !st.resumeTimeSeconds || seekTo) return;
        const apply = () => {
          if (st.resumeTimeSeconds < (el.duration || Infinity) - 5) el.currentTime = st.resumeTimeSeconds;
        };
        if (el.readyState >= 1) apply();
        else el.addEventListener('loadedmetadata', apply, { once: true });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [resourceId]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !seekTo) return;
    const go = () => {
      el.currentTime = seekTo.seconds;
      el.play().catch(() => {});
    };
    if (el.readyState >= 1) go();
    else el.addEventListener('loadedmetadata', go, { once: true });
  }, [seekTo?.nonce]);

  const save = (force = false) => {
    const el = ref.current;
    if (!el) return;
    const now = Date.now();
    if (!force && now - lastSaved.current < 5000) return;
    lastSaved.current = now;
    const t = el.duration && el.currentTime > el.duration - 10 ? 0 : el.currentTime;
    apiSend('POST', '/api/playback/state', { resourceId, assetId, resumeTimeSeconds: t }).catch(() => {});
  };

  useEffect(() => () => save(true), [resourceId]);

  if (failed) {
    return (
      <div className="w-full h-full flex items-center justify-center text-center p-6 text-sm text-slate-300">
        This file's codec can't be decoded by the built-in player. Open it in an external player such as mpv or VLC.
      </div>
    );
  }

  return (
    <video
      ref={ref}
      src={apiUrl(mediaUrl)}
      poster={poster ? apiUrl(poster) : undefined}
      controls
      crossOrigin="anonymous"
      className="w-full h-full bg-black"
      onTimeUpdate={() => save()}
      onPause={() => save(true)}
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
