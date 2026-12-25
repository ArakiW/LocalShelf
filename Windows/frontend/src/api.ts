// Shared access to the local Python backend (127.0.0.1 only).

declare global {
  interface Window {
    electronAPI?: {
      selectImage: () => Promise<string | null>;
      selectVideo?: () => Promise<string | null>;
      selectDrive: () => Promise<string | null>;
      platform: string;
      backendUrl: string;
    };
  }
}

export const API_BASE: string = window.electronAPI?.backendUrl || 'http://127.0.0.1:48201';

export class ApiError extends Error {
  readonly status: number;
  readonly path: string;

  constructor(status: number, message: string, path: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.path = path;
  }
}

export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (typeof err === 'object' && err !== null && (err as { name?: string }).name === 'AbortError')
  );
}

/** Resolves backend-relative URLs (/api/thumb?...) to absolute ones; leaves other URLs alone. */
export function apiUrl(path?: string | null): string {
  if (!path) return '';
  if (path.startsWith('/api/')) return API_BASE + path;
  return path;
}

/**
 * Resolves a thumbnail/image URL safe for HTML5 Canvas `crossOrigin="anonymous"` reads
 * (appends `cors=1` cache-buster on `/api/thumb` endpoints so non-CORS disk cache entries
 * never taint canvas exports or RGB histograms).
 */
export function corsThumbUrl(path?: string | null, size?: number): string {
  if (!path) return '';
  let next = path;
  if (size !== undefined && /size=\d+/.test(next)) {
    next = next.replace(/size=\d+/, `size=${size}`);
  }
  const resolved = apiUrl(next);
  if (resolved.includes('/api/thumb') && !/[?&]cors=1\b/.test(resolved)) {
    return `${resolved}${resolved.includes('?') ? '&' : '?'}cors=1`;
  }
  return resolved;
}

export async function apiGet<T = any>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(API_BASE + path, signal ? { signal } : undefined);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, data?.error || `HTTP ${res.status}`, path);
  }
  return data as T;
}

export async function apiSend<T = any>(
  method: 'POST' | 'DELETE',
  path: string,
  body?: unknown,
  signal?: AbortSignal
): Promise<T> {
  const res = await fetch(API_BASE + path, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, data?.error || `HTTP ${res.status}`, path);
  }
  return data as T;
}

/** Reveal a local file or folder in Windows Explorer via the loopback backend. */
export async function revealInExplorer(target: { resourceId?: string; path?: string }): Promise<void> {
  if (!target.resourceId && !target.path) return;
  await apiSend('POST', '/api/system/reveal', target);
}

/** Open a media resource in the configured external player (mpv, PotPlayer, VLC, or OS default). */
export async function openExternalMedia(opts: {
  resourceId: string;
  player?: string;
  startSeconds?: number;
}): Promise<{ player?: string; status?: string }> {
  return apiSend<{ player?: string; status?: string }>('POST', '/api/system/open', {
    resourceId: opts.resourceId,
    player: opts.player || 'default',
    startSeconds: opts.startSeconds || 0,
  });
}

export function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

export function formatDuration(seconds?: number | null): string {
  const t = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const ss = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${String(m).padStart(2, '0')}:${ss}`;
}

export function parseTimestampSeconds(timestamp?: string | null, explicitSeconds?: number | null): number {
  if (explicitSeconds != null && Number.isFinite(explicitSeconds)) return explicitSeconds;
  if (!timestamp) return 0;
  const parts = timestamp.split(':').map(Number);
  if (parts.length === 3) return (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0);
  if (parts.length === 2) return (parts[0] || 0) * 60 + (parts[1] || 0);
  return Number(timestamp) || 0;
}

export function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    qs.set(k, String(v));
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
}
