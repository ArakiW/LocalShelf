import React, { useState, useEffect } from 'react';
import { Search, Film, Camera, Bird, Music, Tv, MessageSquareQuote, X } from 'lucide-react';
import { apiGet, apiUrl, buildQuery } from '../api';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onNavigate?: (kind: string, assetId?: string) => void;
}

interface SearchHit {
  assetId: string;
  kind: string;
  title: string;
  snippet: string;
  thumbUrl?: string;
  poster?: string;
  cover?: string;
  timestamp?: string;
  year?: number;
  artist?: string;
}

const KIND_TABS = [
  { id: 'all', label: '全部' },
  { id: 'bird', label: '鸟类观测' },
  { id: 'photo', label: '照片' },
  { id: 'film', label: '电影' },
  { id: 'series', label: '剧集' },
  { id: 'album', label: '音乐' },
  { id: 'quote', label: '台词' },
];

const KindIcon: React.FC<{ kind: string }> = ({ kind }) => {
  switch (kind) {
    case 'film':
      return <Film className="w-4 h-4 text-sky-400" />;
    case 'quote':
      return <MessageSquareQuote className="w-4 h-4 text-indigo-400" />;
    case 'series':
      return <Tv className="w-4 h-4 text-rose-400" />;
    case 'album':
      return <Music className="w-4 h-4 text-fuchsia-400" />;
    case 'bird':
      return <Bird className="w-4 h-4 text-emerald-400" />;
    default:
      return <Camera className="w-4 h-4 text-amber-400" />;
  }
};

export const HybridSearchModal: React.FC<Props> = ({ isOpen, onClose, onNavigate }) => {
  const [query, setQuery] = useState<string>('');
  const [kindFilter, setKindFilter] = useState<string>('all');
  const [results, setResults] = useState<SearchHit[]>([]);
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => Math.min(Math.max(results.length - 1, 0), i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && results[activeIndex]) {
        const hit = results[activeIndex];
        onNavigate?.(hit.kind, hit.assetId);
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose, results, activeIndex, onNavigate]);

  useEffect(() => {
    if (!query.trim()) {
      setResults([]);
      setError(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoading(true);
      const qs = buildQuery({ q: query, kind: kindFilter === 'all' ? undefined : kindFilter });
      apiGet<SearchHit[] | { results: SearchHit[] }>(`/api/search${qs}`)
        .then((data) => {
          if (cancelled) return;
          setResults(Array.isArray(data) ? data : data.results || []);
          setActiveIndex(0);
          setError(null);
        })
        .catch((err) => {
          if (cancelled) return;
          setResults([]);
          setError(err instanceof Error ? err.message : 'Search backend unavailable');
        })
        .finally(() => !cancelled && setLoading(false));
    }, 160);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, kindFilter]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-20 bg-black/80 backdrop-blur-md p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-slate-900 border border-slate-700 rounded-2xl overflow-hidden shadow-2xl flex flex-col max-h-[82vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center px-4 py-3.5 border-b border-slate-800 bg-slate-950/60">
          <Search className="w-5 h-5 text-sky-400 mr-3 shrink-0" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="全局检索：鸟种中英拉丁名、台词、电影、剧集、相册、自定义标签..."
            className="w-full bg-transparent text-white placeholder-slate-500 focus:outline-none text-sm select-text"
          />
          {query && (
            <button onClick={() => setQuery('')} className="text-slate-400 hover:text-white mr-2">
              <X className="w-4 h-4" />
            </button>
          )}
          <button onClick={onClose} className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-400 font-mono">
            ESC
          </button>
        </div>

        {/* Category Filter Chips */}
        <div className="px-4 py-2 border-b border-slate-800/80 bg-slate-950/40 flex flex-wrap items-center gap-1.5 text-[11px]">
          {KIND_TABS.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setKindFilter(tab.id)}
              className={`px-2.5 py-0.5 rounded-full font-semibold transition-colors ${
                kindFilter === tab.id ? 'bg-sky-500 text-black' : 'bg-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Results */}
        <div className="p-3 overflow-y-auto space-y-2">
          {error && (
            <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-800/60 text-xs text-rose-300">{error}</div>
          )}
          {results.length > 0 ? (
            results.map((item, idx) => {
              const img = item.thumbUrl || item.poster || item.cover;
              const selected = idx === activeIndex;
              return (
                <div
                  key={`${item.assetId}-${item.kind}-${idx}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    onNavigate?.(item.kind, item.assetId);
                    onClose();
                  }}
                  className={`p-3 rounded-xl border cursor-pointer transition-colors flex gap-3 ${
                    selected
                      ? 'bg-sky-500/15 border-sky-500/60'
                      : 'bg-slate-950/40 hover:bg-slate-800/60 border-slate-800/80'
                  }`}
                >
                  {img ? (
                    <img src={apiUrl(img)} alt="" loading="lazy" className="w-12 h-14 rounded-lg object-cover border border-slate-800 shrink-0" />
                  ) : null}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <KindIcon kind={item.kind} />
                        <span className="text-sm font-semibold text-white truncate">
                          {item.title}{item.year ? ` (${item.year})` : ''}
                        </span>
                        {item.timestamp && (
                          <span className="text-[10px] font-mono text-sky-300 shrink-0">[{item.timestamp}]</span>
                        )}
                      </div>
                      <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-400 shrink-0">
                        {item.kind}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 line-clamp-2">
                      {item.artist ? `${item.artist} — ` : ''}
                      {item.snippet}
                    </p>
                  </div>
                </div>
              );
            })
          ) : (
            !error && (
              <div className="py-12 text-center text-xs text-slate-500">
                {query ? (loading ? '正在检索...' : '未找到匹配资产') : '输入关键词即可秒搜全库电影、台词、照片、音乐、标签与鸟类观测 (↑↓ 选择 · Enter 跳转)'}
              </div>
            )
          )}
        </div>

        <div className="px-4 py-2 border-t border-slate-800 bg-slate-950/80 text-[11px] text-slate-400 flex items-center justify-between">
          <span>Bilingual CJK + Latin FTS5 · ↑↓ Enter 快捷导航</span>
          <span>{results.length ? `${results.length} 条结果` : ''}</span>
        </div>
      </div>
    </div>
  );
};
