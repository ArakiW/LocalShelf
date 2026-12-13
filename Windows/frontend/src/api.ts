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

/** Resolves backend-relative URLs (/api/thumb?...) to absolute ones; leaves other URLs alone. */
export function apiUrl(path?: string | null): string {
  if (!path) return '';
  if (path.startsWith('/api/')) return API_BASE + path;
  return path;
}

export async function apiGet<T = any>(path: string): Promise<T> {
  const res = await fetch(API_BASE + path);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data as T;
}

export async function apiSend<T = any>(method: 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const res = await fetch(API_BASE + path, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data as T;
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

export function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    qs.set(k, String(v));
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
}
