import React, { useState, useEffect } from 'react';
import {
  Bird,
  Camera,
  Film,
  Loader2,
  MessageSquareQuote,
  Music,
  Search,
  Tv,
  X,
} from 'lucide-react';
import { apiGet, apiUrl, buildQuery, isAbortError } from '../api';
import { Badge, FilterPill, Modal } from './ui';
import type { SearchHit } from '../types';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onNavigate?: (kind: string, assetId?: string) => void;
}

const KIND_TABS = [
  { id: 'all', label: '全部' },
  { id: 'bird', label: '鸟类观测' },
  { id: 'photo', label: '照片' },
  { id: 'film', label: '电影' },
  { id: 'series', label: '剧集' },
  { id: 'album', label: '音乐' },
  { id: 'quote', label: '台词' },
] as const;

const KIND_LABEL: Record<string, string> = {
  bird: '鸟类',
  photo: '照片',
  film: '电影',
  series: '剧集',
  album: '音乐',
  quote: '台词',
};

const KindIcon: React.FC<{ kind: string }> = ({ kind }) => {
  switch (kind) {
    case 'film':
      return <Film className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />;
    case 'quote':
      return <MessageSquareQuote className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />;
    case 'series':
      return <Tv className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />;
    case 'album':
      return <Music className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />;
    case 'bird':
      return <Bird className="w-4 h-4 text-bio shrink-0" aria-hidden="true" />;
    default:
      return <Camera className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />;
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
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => Math.min(Math.max(results.length - 1, 0), i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && results[activeIndex]) {
        e.preventDefault();
        const hit = results[activeIndex];
        onNavigate?.(hit.kind, hit.assetId);
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose, results, activeIndex, onNavigate]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setError(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      const qs = buildQuery({ q: trimmed, kind: kindFilter === 'all' ? undefined : kindFilter });
      apiGet<SearchHit[] | { results: SearchHit[] }>(`/api/search${qs}`, controller.signal)
        .then((data) => {
          if (controller.signal.aborted) return;
          setResults(Array.isArray(data) ? data : data.results || []);
          setActiveIndex(0);
          setError(null);
        })
        .catch((err) => {
          if (isAbortError(err) || controller.signal.aborted) return;
          setResults([]);
          setError(err instanceof Error ? err.message : '检索服务暂时不可用');
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 150);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, kindFilter]);

  return (
    <Modal
      open={isOpen}
      onClose={onClose}
      bare
      alignTop
      size="md"
      ariaLabel="全局资产检索"
    >
      {/* Search Input Row */}
      <div className="flex items-center px-4 py-3 border-b border-border-subtle bg-shell gap-2.5 shrink-0">
        {loading ? (
          <Loader2 className="w-4 h-4 text-accent animate-spin shrink-0" aria-hidden="true" />
        ) : (
          <Search className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
        )}
        <input
          type="text"
          autoFocus
          value={query}
          aria-label="全局检索关键词"
          onChange={(e) => setQuery(e.target.value)}
          placeholder="全局检索：鸟种中英拉丁名、台词、电影、剧集、相册、自定义标签..."
          className="w-full bg-transparent text-ink-primary placeholder:text-ink-muted focus:outline-none focus-visible:outline-none focus-visible:shadow-none text-sm"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="清空输入"
            className="p-1 rounded-md text-ink-muted hover:text-ink-primary transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭搜索"
          className="text-[11px] px-2 py-0.5 rounded-md bg-elevated text-ink-muted hover:text-ink-primary font-mono border border-border-subtle shrink-0 select-none"
        >
          ESC
        </button>
      </div>

      {/* Category Filter Chips */}
      <div className="px-4 py-2 border-b border-border-subtle bg-shell/60 flex flex-wrap items-center gap-1.5 shrink-0">
        {KIND_TABS.map((tab) => (
          <FilterPill
            key={tab.id}
            active={kindFilter === tab.id}
            tone={tab.id === 'bird' ? 'bio' : 'accent'}
            onClick={() => setKindFilter(tab.id)}
          >
            {tab.label}
          </FilterPill>
        ))}
      </div>

      {/* Results List */}
      <div
        role="listbox"
        aria-label="搜索结果"
        className="p-3 overflow-y-auto space-y-1.5 flex-1 min-h-0 max-h-[60vh]"
      >
        {error && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-danger-tint border border-danger-border text-xs text-danger"
          >
            {error}
          </div>
        )}

        {results.length > 0 ? (
          results.map((item, idx) => {
            const img = item.thumbUrl || item.poster || item.cover;
            const selected = idx === activeIndex;
            return (
              <button
                key={`${item.assetId}-${item.kind}-${idx}`}
                type="button"
                role="option"
                aria-selected={selected}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  onNavigate?.(item.kind, item.assetId);
                  onClose();
                }}
                className={`w-full text-left p-2.5 rounded-xl border transition-colors duration-150 ease-studio flex items-center gap-3 ${
                  selected
                    ? 'bg-accent-tint border-accent-border'
                    : 'bg-inset/70 hover:bg-elevated/70 border-border-subtle'
                }`}
              >
                {img ? (
                  <img
                    src={apiUrl(img)}
                    alt=""
                    loading="lazy"
                    className="w-11 h-14 rounded-lg object-cover border border-border-subtle shrink-0 bg-inset"
                  />
                ) : null}

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <KindIcon kind={item.kind} />
                      <span className="text-[13px] font-semibold text-ink-primary truncate">
                        {item.title}
                        {item.year ? ` (${item.year})` : ''}
                      </span>
                      {item.timestamp && (
                        <span className="text-[11px] font-mono tabular-nums text-accent shrink-0">
                          [{item.timestamp}]
                        </span>
                      )}
                    </div>
                    <Badge
                      tone={item.kind === 'bird' ? 'bio' : 'neutral'}
                      size="xs"
                    >
                      {KIND_LABEL[item.kind] || item.kind}
                    </Badge>
                  </div>
                  <p className="text-xs text-ink-muted line-clamp-2 leading-5">
                    {item.artist ? `${item.artist} — ` : ''}
                    {item.snippet}
                  </p>
                </div>
              </button>
            );
          })
        ) : (
          !error && (
            <div className="py-12 text-center text-xs text-ink-muted px-4">
              {query.trim()
                ? loading
                  ? '正在检索全库索引...'
                  : `未找到与“${query.trim()}”匹配的资产，可尝试切换上方分类筛选`
                : '输入关键词即可秒搜全库电影、台词、照片、音乐、标签与鸟类观测（↑↓ 选择 · Enter 跳转）'}
            </div>
          )
        )}
      </div>

      {/* Footer Hints */}
      <div className="px-4 py-2 border-t border-border-subtle bg-shell text-[11px] text-ink-muted flex items-center justify-between tabular-nums shrink-0 select-none">
        <span>中英双语 FTS5 全文检索 · ↑↓ 选择 · Enter 跳转</span>
        <span>{results.length > 0 ? `${results.length} 条匹配` : ''}</span>
      </div>
    </Modal>
  );
};
