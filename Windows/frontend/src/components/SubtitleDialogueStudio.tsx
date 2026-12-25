import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  Download,
  Film,
  Play,
  Quote,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import {
  apiGet,
  apiUrl,
  buildQuery,
  corsThumbUrl,
  isAbortError,
  openExternalMedia,
  parseTimestampSeconds,
} from '../api';
import {
  Badge,
  Button,
  EmptyState,
  Modal,
  SearchInput,
  StudioHeader,
  useToast,
} from './ui';
import type { DialogueQuote, SearchHit } from '../types';

interface Props {
  quotes?: DialogueQuote[];
}

// 100% offline sample quotes (no external Unsplash image dependencies)
const DEFAULT_QUOTES: DialogueQuote[] = [
  {
    id: 'quote_interstellar_gentle',
    film: 'Interstellar',
    year: 2014,
    timestamp: '00:43:21',
    timestampSeconds: 2601,
    speaker: 'Professor Brand (Michael Caine)',
    textEn:
      'Do not go gentle into that good night; Old age should burn and rave at close of day; Rage, rage against the dying of the light.',
    textZh: '不要温和地走进那个良夜，白昼将尽，暮年仍应燃烧咆哮；怒斥，怒斥光明的消逝。',
    badge: '逐字经典台词',
    poster: null,
  },
  {
    id: 'quote_blade_runner_tears',
    film: 'Blade Runner 2049',
    year: 2017,
    timestamp: '01:52:10',
    timestampSeconds: 6730,
    speaker: 'Rick Deckard (Harrison Ford)',
    textEn: "I know what's real... All those moments will be lost in time, like tears in rain.",
    textZh: '我深知什么是真实……所有这些瞬间都将消逝于时光之中，一如雨中的泪水。',
    badge: '跨字幕行经典',
    poster: null,
  },
  {
    id: 'quote_bleach_zanpakuto',
    film: 'BLEACH 死神',
    year: 2004,
    timestamp: '00:14:35',
    timestampSeconds: 875,
    speaker: '黑崎一护 (Ichigo Kurosaki)',
    textEn: "If I don't wield the sword, I can't protect you. If I keep wielding the sword, I can't embrace you.",
    textZh: '如果我手中没有剑，我就无法保护你；如果我一直握着剑，我就无法抱紧你。',
    badge: '动漫灵魂独白',
    poster: null,
  },
];

const QuotePoster: React.FC<{
  src: string | null;
  alt: string;
  className: string;
  filmTitle?: string;
}> = ({ src, alt, className, filmTitle }) =>
  src ? (
    <img src={apiUrl(src)} alt={alt} loading="lazy" className={className} />
  ) : (
    <div
      className={`${className} bg-gradient-to-br from-elevated via-surface to-inset flex flex-col items-center justify-center gap-2 px-4 text-center relative`}
    >
      <div className="w-10 h-10 rounded-xl bg-accent-tint border border-accent-border flex items-center justify-center text-accent">
        <Film className="w-5 h-5" aria-hidden="true" />
      </div>
      {filmTitle && (
        <span className="text-[11px] font-mono uppercase tracking-widest text-ink-muted truncate max-w-full">
          {filmTitle}
        </span>
      )}
    </div>
  );

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const ch of text) {
    const next = current + ch;
    if (ctx.measureText(next).width > maxWidth && current) {
      lines.push(current);
      current = ch;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export const SubtitleDialogueStudio: React.FC<Props> = ({ quotes = DEFAULT_QUOTES }) => {
  const toast = useToast();
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [ftsQuotes, setFtsQuotes] = useState<DialogueQuote[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [selectedQuote, setSelectedQuote] = useState<DialogueQuote | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Live full-library SQLite FTS5 subtitle search with AbortController cancellation
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setFtsQuotes(null);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    setSearching(true);

    const timer = window.setTimeout(() => {
      apiGet<SearchHit[]>(
        `/api/search${buildQuery({ q, kind: 'quote', limit: 90 })}`,
        controller.signal
      )
        .then((hits) => {
          if (controller.signal.aborted) return;
          if (Array.isArray(hits) && hits.length > 0) {
            setFtsQuotes(
              hits.map((h, i) => {
                const body = String(h.snippet || '').trim();
                const hasCJK = /[\u4e00-\u9fff]/.test(body);
                return {
                  id: `fts_${h.assetId}_${h.timestamp || i}_${i}`,
                  film: h.film || h.title || 'Unknown Film',
                  year: h.year ?? null,
                  timestamp: h.timestamp || '00:00:00',
                  timestampSeconds: h.timestampSeconds ?? parseTimestampSeconds(h.timestamp),
                  speaker: 'FTS5 字幕检索命中',
                  textZh: hasCJK ? body : '',
                  textEn: hasCJK ? '' : body,
                  badge: 'FTS5 字幕命中',
                  poster: h.poster || null,
                  assetId: h.assetId,
                  resourceId: h.resourceId,
                };
              })
            );
          } else {
            setFtsQuotes([]);
          }
        })
        .catch((err) => {
          if (!isAbortError(err) && !controller.signal.aborted) {
            setFtsQuotes(null);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

  const localFiltered = quotes.filter((q) => {
    const term = searchQuery.trim().toLowerCase();
    if (!term) return true;
    return (
      (q.textZh || '').toLowerCase().includes(term) ||
      (q.textEn || '').toLowerCase().includes(term) ||
      (q.film || '').toLowerCase().includes(term) ||
      (q.speaker || '').toLowerCase().includes(term)
    );
  });

  const displayedQuotes =
    searchQuery.trim() && ftsQuotes !== null
      ? ftsQuotes.length > 0
        ? ftsQuotes
        : localFiltered
      : localFiltered;

  const handleCopy = async (quote: DialogueQuote) => {
    const text = `${[quote.textZh && `「${quote.textZh}」`, quote.textEn && `"${quote.textEn}"`]
      .filter(Boolean)
      .join('\n')}\n— ${quote.film}${quote.year ? ` (${quote.year})` : ''} [${quote.timestamp}]`;

    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(quote.id);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 2000);
      toast.success('已复制台词到剪贴板');
    } catch {
      toast.error('剪贴板写入受限，请直接框选台词文本手动复制');
    }
  };

  const playAtTimestamp = async (quote: DialogueQuote) => {
    if (!quote.resourceId) return;
    try {
      const resp = await openExternalMedia({
        resourceId: quote.resourceId,
        player: 'default',
        startSeconds: parseTimestampSeconds(quote.timestamp, quote.timestampSeconds),
      });
      toast.info(`已调用 ${resp.player || '系统播放器'} 定位至 ${quote.film} [${quote.timestamp}]`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '外置播放器启动失败');
    }
  };

  const downloadPosterPng = async (quote: DialogueQuote) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1350;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Obsidian Darkroom vertical gradient backdrop
    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0, '#141923');
    grad.addColorStop(0.55, '#0f131b');
    grad.addColorStop(1, '#0b0e14');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle archival border frame
    ctx.strokeStyle = 'rgba(148,163,184,0.18)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(40, 40, canvas.width - 80, canvas.height - 80, 24);
    ctx.stroke();

    // Optional film poster header (loaded via corsThumbUrl so canvas is NEVER tainted!)
    let y = 92;
    let drewPoster = false;
    if (quote.poster) {
      const safePosterUrl = corsThumbUrl(quote.poster, 720);
      drewPoster = await new Promise<boolean>((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          const pw = 920;
          const ph = 520;
          const px = 80;
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(px, y, pw, ph, 20);
          ctx.clip();
          const scale = Math.max(pw / img.naturalWidth, ph / img.naturalHeight);
          const dw = img.naturalWidth * scale;
          const dh = img.naturalHeight * scale;
          ctx.drawImage(img, px + (pw - dw) / 2, y + (ph - dh) / 2, dw, dh);
          ctx.restore();
          ctx.strokeStyle = 'rgba(148,163,184,0.24)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.roundRect(px, y, pw, ph, 20);
          ctx.stroke();
          resolve(true);
        };
        img.onerror = () => resolve(false);
        img.src = safePosterUrl;
      });
    }

    if (drewPoster) {
      y += 610;
    } else {
      // Crisp offline darkroom typographic plate when no poster image exists
      const px = 80;
      const pw = 920;
      const ph = 240;
      ctx.fillStyle = '#0c1017';
      ctx.beginPath();
      ctx.roundRect(px, y, pw, ph, 20);
      ctx.fill();
      ctx.strokeStyle = 'rgba(56,189,248,0.26)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#38bdf8';
      ctx.font = 'bold 26px Consolas, monospace';
      ctx.fillText('LOCALSHELF CINEMA ARCHIVE', px + 44, y + 76);
      ctx.fillStyle = '#f1f5f9';
      ctx.font = 'bold 48px "Microsoft YaHei", "Segoe UI", sans-serif';
      const titleLines = wrapText(ctx, quote.film, pw - 88).slice(0, 2);
      titleLines.forEach((line, idx) => {
        ctx.fillText(line, px + 44, y + 144 + idx * 56);
      });
      y += 330;
    }

    // Quote mark accent
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 84px Georgia, serif';
    ctx.fillText('“', 80, y);
    y += 50;

    // Primary dialogue text
    const mainText = quote.textZh || quote.textEn || '';
    ctx.fillStyle = '#f1f5f9';
    ctx.font = 'bold 42px "Microsoft YaHei", "Segoe UI", sans-serif';
    const mainLines = wrapText(ctx, mainText, 900).slice(0, 6);
    for (const line of mainLines) {
      ctx.fillText(line, 90, y);
      y += 64;
    }

    // Secondary English line if bilingual
    if (quote.textZh && quote.textEn) {
      y += 16;
      ctx.fillStyle = '#8b9bb0';
      ctx.font = 'italic 26px Georgia, serif';
      const enLines = wrapText(ctx, `"${quote.textEn}"`, 900).slice(0, 4);
      for (const line of enLines) {
        ctx.fillText(line, 90, y);
        y += 40;
      }
    }

    // Footer bar
    ctx.strokeStyle = 'rgba(148,163,184,0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(80, 1175);
    ctx.lineTo(1000, 1175);
    ctx.stroke();

    ctx.fillStyle = '#f1f5f9';
    ctx.font = 'bold 30px "Microsoft YaHei", "Segoe UI", sans-serif';
    ctx.fillText(`${quote.film}${quote.year ? ` (${quote.year})` : ''}`, 80, 1232);

    ctx.fillStyle = '#f59e0b';
    ctx.font = 'bold 26px Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(quote.timestamp, 1000, 1232);

    ctx.fillStyle = '#8b9bb0';
    ctx.font = '22px "Segoe UI", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('LocalShelf Cinema Archive · Offline Subtitle Quote Card', 80, 1282);

    try {
      const dataUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.download = `localshelf_quote_${quote.film.replace(/[^a-zA-Z0-9\u4e00-\u9fff]+/g, '_')}.png`;
      a.href = dataUrl;
      a.click();
      toast.success('已导出高清台词海报 PNG');
    } catch {
      toast.error('导出 PNG 失败：海报图片跨域受限，请稍后重试');
    }
  };

  return (
    <div className="space-y-4">
      <StudioHeader
        icon={Quote}
        title="台词原声与金句工坊"
        subtitleEn="Subtitle Dialogue Studio"
        description="SQLite FTS5 全库 SRT/ASS 字幕毫秒级检索 · 定位时间轴唤起播放 · 高清金句海报 PNG 离线导出"
        actions={
          <SearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            loading={searching}
            placeholder="全文检索本地 SRT/ASS 字幕台词、电影名..."
            className="w-full md:w-96"
          />
        }
      />

      {searchQuery.trim() && ftsQuotes !== null && (
        <div className="flex items-center justify-between gap-2 text-xs text-ink-muted px-1">
          <span>
            FTS5 全库字幕检索「<span className="text-accent font-semibold">{searchQuery.trim()}</span>」共命中{' '}
            <span className="text-ink-primary font-mono tabular-nums font-semibold">
              {displayedQuotes.length}
            </span>{' '}
            条台词
          </span>
          <Button
            variant="ghost"
            size="xs"
            leftIcon={<RotateCcw className="w-3 h-3" />}
            onClick={() => setSearchQuery('')}
          >
            清除检索
          </Button>
        </div>
      )}

      {/* Quote Cards Grid */}
      {displayedQuotes.length === 0 ? (
        <EmptyState
          icon={<Quote className="w-5 h-5" />}
          title={searchQuery.trim() ? `没有匹配「${searchQuery.trim()}」的本地字幕台词` : '暂无已索引的台词金句'}
          description="挂载含外挂 .srt/.ass 字幕的电影目录，或在电影详情中点击“提取内封字幕至台词库”即可实时检索。"
          action={
            searchQuery.trim() ? (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                onClick={() => setSearchQuery('')}
              >
                清除检索条件
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {displayedQuotes.map((quote) => (
            <article
              key={quote.id}
              className="group bg-surface border border-border-subtle hover:border-accent-border rounded-xl overflow-hidden flex flex-col justify-between transition-colors duration-150 ease-studio"
            >
              {/* Backdrop Visual */}
              <div className="relative h-36 overflow-hidden bg-inset border-b border-border-subtle">
                <QuotePoster
                  src={quote.poster}
                  alt={quote.film}
                  filmTitle={quote.film}
                  className="w-full h-full object-cover opacity-70 group-hover:scale-105 transition-transform duration-300 ease-studio"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-surface via-surface/50 to-transparent" />

                <div className="absolute top-2.5 left-3 right-3 flex items-center justify-between gap-2">
                  <Badge tone="accent" size="xs" className="max-w-[65%] truncate">
                    {quote.badge}
                  </Badge>
                  <Badge
                    tone="warning"
                    mono
                    size="xs"
                    icon={<Clock className="w-3 h-3" aria-hidden="true" />}
                  >
                    {quote.timestamp}
                  </Badge>
                </div>

                <div className="absolute bottom-2.5 left-3.5 right-3.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-ink-primary select-text">
                    <Film className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" />
                    <span className="truncate">{quote.film}</span>
                    {quote.year ? (
                      <span className="text-ink-muted font-normal tabular-nums shrink-0">
                        ({quote.year})
                      </span>
                    ) : null}
                  </div>
                  <div className="text-[11px] text-ink-muted truncate select-text mt-0.5">
                    {quote.speaker}
                  </div>
                </div>
              </div>

              {/* Selectable Dialogue Copy */}
              <div className="p-4 flex-1 flex flex-col justify-between gap-4">
                <div className="space-y-2 select-text">
                  <p className="text-[13px] font-semibold text-ink-primary leading-relaxed">
                    {quote.textZh ? `“${quote.textZh}”` : `"${quote.textEn}"`}
                  </p>
                  {quote.textZh && quote.textEn ? (
                    <p className="text-xs text-ink-muted leading-relaxed italic">
                      "{quote.textEn}"
                    </p>
                  ) : null}
                </div>

                {/* Action Row */}
                <div className="pt-3 border-t border-border-subtle flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="xs"
                      leftIcon={<Sparkles className="w-3 h-3 text-accent" />}
                      onClick={() => setSelectedQuote(quote)}
                    >
                      海报卡
                    </Button>
                    {quote.resourceId && (
                      <Button
                        variant="outline"
                        size="xs"
                        leftIcon={<Play className="w-3 h-3 text-bio fill-current" />}
                        title={`跳转至 ${quote.timestamp} 播放原片`}
                        onClick={() => playAtTimestamp(quote)}
                      >
                        此刻播放
                      </Button>
                    )}
                  </div>

                  <Button
                    variant="secondary"
                    size="xs"
                    leftIcon={
                      copiedId === quote.id ? (
                        <Check className="w-3 h-3 text-bio" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )
                    }
                    onClick={() => handleCopy(quote)}
                  >
                    {copiedId === quote.id ? '已复制' : '复制'}
                  </Button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Quote Poster Card Modal */}
      <Modal
        open={Boolean(selectedQuote)}
        onClose={() => setSelectedQuote(null)}
        size="sm"
        icon={<Sparkles className="w-4 h-4 text-warning" />}
        title="影视金句原声海报卡片"
        subtitle={
          selectedQuote
            ? `${selectedQuote.film}${selectedQuote.year ? ` (${selectedQuote.year})` : ''} · ${selectedQuote.timestamp}`
            : undefined
        }
        footer={
          selectedQuote ? (
            <>
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Copy className="w-3.5 h-3.5" />}
                onClick={() => handleCopy(selectedQuote)}
              >
                复制台词
              </Button>
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Download className="w-3.5 h-3.5" />}
                onClick={() => downloadPosterPng(selectedQuote)}
              >
                导出高清海报 PNG
              </Button>
            </>
          ) : undefined
        }
      >
        {selectedQuote && (
          <div className="bg-inset p-5 rounded-xl border border-border-subtle space-y-5 text-center">
            <QuotePoster
              src={selectedQuote.poster}
              alt={selectedQuote.film}
              filmTitle={selectedQuote.film}
              className="w-full h-44 object-cover rounded-lg border border-border-subtle"
            />

            <div className="space-y-2.5 px-2 select-text">
              <p className="text-sm font-semibold text-ink-primary leading-relaxed">
                {selectedQuote.textZh ? `“${selectedQuote.textZh}”` : `"${selectedQuote.textEn}"`}
              </p>
              {selectedQuote.textZh && selectedQuote.textEn ? (
                <p className="text-xs text-ink-muted leading-relaxed italic">
                  "{selectedQuote.textEn}"
                </p>
              ) : null}
            </div>

            <div className="pt-3.5 border-t border-border-subtle flex items-center justify-between text-[11px] text-ink-muted px-1">
              <div className="text-left min-w-0">
                <div className="font-semibold text-ink-secondary truncate">
                  {selectedQuote.speaker}
                </div>
                <div className="text-[11px] text-ink-muted truncate">
                  {selectedQuote.film}
                  {selectedQuote.year ? ` (${selectedQuote.year})` : ''}
                </div>
              </div>
              <Badge tone="warning" mono size="xs">
                {selectedQuote.timestamp}
              </Badge>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default SubtitleDialogueStudio;
