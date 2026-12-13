import React, { useEffect, useState } from 'react';
import { Quote, Search, Clock, Film, Copy, Check, Sparkles, Play, Download, Loader2 } from 'lucide-react';
import { apiGet, apiSend, apiUrl, buildQuery } from '../api';

interface DialogueQuote {
  id: string;
  film: string;
  year: number | null;
  timestamp: string;
  timestampSeconds?: number;
  speaker: string;
  textEn: string;
  textZh: string;
  badge: string;
  poster: string | null;
  assetId?: string;
  resourceId?: string;
}

const QuotePoster: React.FC<{ src: string | null; alt: string; className: string }> = ({ src, alt, className }) =>
  src ? (
    <img src={apiUrl(src)} alt={alt} loading="lazy" className={className} />
  ) : (
    <div className={`${className} bg-gradient-to-br from-sky-950 to-slate-950 flex items-center justify-center`}>
      <Film className="w-8 h-8 text-slate-700" />
    </div>
  );

interface Props {
  quotes?: DialogueQuote[];
}

const DEFAULT_QUOTES: DialogueQuote[] = [
  {
    id: 'quote_interstellar_gentle',
    film: 'Interstellar',
    year: 2014,
    timestamp: '00:43:21',
    timestampSeconds: 2601,
    speaker: 'Professor Brand (Michael Caine)',
    textEn: 'Do not go gentle into that good night; Old age should burn and rave at close of day; Rage, rage against the dying of the light.',
    textZh: '不要温和地走进那个良夜，白昼将尽，暮年仍应燃烧咆哮；怒斥，怒斥光明的消逝。',
    badge: 'Verbatim Quote (逐字经典台词)',
    poster: 'https://images.unsplash.com/photo-1506703719100-a0f3a48c0f86?w=600&auto=format&fit=crop&q=80',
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
    badge: 'Cross-Cue Dialogue (跨字幕行经典)',
    poster: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=600&auto=format&fit=crop&q=80',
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
    badge: 'Anime Monologue (动漫灵魂独白)',
    poster: 'https://images.unsplash.com/photo-1578632767115-351597cf2477?w=600&auto=format&fit=crop&q=80',
  },
];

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
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [ftsQuotes, setFtsQuotes] = useState<DialogueQuote[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [selectedQuote, setSelectedQuote] = useState<DialogueQuote | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Live full-library SQLite FTS5 subtitle search across ALL indexed SRT/ASS cues!
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setFtsQuotes(null);
      setSearching(false);
      return;
    }
    setSearching(true);
    const t = setTimeout(() => {
      apiGet<any[]>(`/api/search${buildQuery({ q, kind: 'quote', limit: 90 })}`)
        .then((hits) => {
          if (hits && hits.length > 0) {
            setFtsQuotes(
              hits.map((h, i) => {
                const body = String(h.snippet || '').trim();
                const hasCJK = /[\u4e00-\u9fff]/.test(body);
                return {
                  id: `fts_${h.assetId}_${h.timestamp || i}_${i}`,
                  film: h.film || h.title || 'Unknown Film',
                  year: h.year || null,
                  timestamp: h.timestamp || '00:00:00',
                  timestampSeconds: h.timestampSeconds ?? 0,
                  speaker: 'FTS5 Subtitle Match',
                  textZh: hasCJK ? body : '',
                  textEn: hasCJK ? '' : body,
                  badge: 'FTS5 全库字幕命中',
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
        .catch(() => setFtsQuotes(null))
        .finally(() => setSearching(false));
    }, 180);
    return () => clearTimeout(t);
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

  const handleCopy = (quote: DialogueQuote) => {
    navigator.clipboard.writeText(
      `${[quote.textZh && `「${quote.textZh}」`, quote.textEn && `"${quote.textEn}"`].filter(Boolean).join('\n')}\n— ${quote.film}${quote.year ? ` (${quote.year})` : ''} [${quote.timestamp}]`
    );
    setCopiedId(quote.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const playAtTimestamp = async (quote: DialogueQuote) => {
    if (!quote.resourceId) return;
    try {
      const resp = await apiSend<any>('POST', '/api/system/open', {
        resourceId: quote.resourceId,
        player: 'default',
        startSeconds: quote.timestampSeconds || 0,
      });
      setToast(`已调用 ${resp.player || '播放器'} 定位至 ${quote.film} [${quote.timestamp}]`);
      setTimeout(() => setToast(null), 3000);
    } catch (e: any) {
      setToast(e.message);
    }
  };

  const downloadPosterPng = async (quote: DialogueQuote) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1350;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Cinematic dark gradient backdrop
    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(0.55, '#090d16');
    grad.addColorStop(1, '#020617');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Optional film poster header
    let y = 90;
    if (quote.poster) {
      await new Promise<void>((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          const pw = 920;
          const ph = 520;
          const px = 80;
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(px, y, pw, ph, 28);
          ctx.clip();
          const scale = Math.max(pw / img.naturalWidth, ph / img.naturalHeight);
          const dw = img.naturalWidth * scale;
          const dh = img.naturalHeight * scale;
          ctx.drawImage(img, px + (pw - dw) / 2, y + (ph - dh) / 2, dw, dh);
          ctx.restore();
          ctx.strokeStyle = 'rgba(148,163,184,0.28)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.roundRect(px, y, pw, ph, 28);
          ctx.stroke();
          resolve();
        };
        img.onerror = () => resolve();
        img.src = apiUrl(quote.poster);
      });
      y += 610;
    } else {
      y += 220;
    }

    // Quote mark accent
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 84px Georgia, serif';
    ctx.fillText('“', 80, y);
    y += 50;

    // Primary text
    const mainText = quote.textZh || quote.textEn || '';
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 42px "Microsoft YaHei", "Segoe UI", sans-serif';
    const mainLines = wrapText(ctx, mainText, 900).slice(0, 6);
    for (const line of mainLines) {
      ctx.fillText(line, 90, y);
      y += 64;
    }

    // Secondary English line if bilingual
    if (quote.textZh && quote.textEn) {
      y += 16;
      ctx.fillStyle = '#94a3b8';
      ctx.font = 'italic 26px Georgia, serif';
      const enLines = wrapText(ctx, `"${quote.textEn}"`, 900).slice(0, 4);
      for (const line of enLines) {
        ctx.fillText(line, 90, y);
        y += 40;
      }
    }

    // Footer bar
    ctx.strokeStyle = 'rgba(51,65,85,0.8)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(80, 1180);
    ctx.lineTo(1000, 1180);
    ctx.stroke();

    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 30px "Microsoft YaHei", "Segoe UI", sans-serif';
    ctx.fillText(`${quote.film}${quote.year ? ` (${quote.year})` : ''}`, 80, 1240);

    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 26px Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(quote.timestamp, 1000, 1240);

    ctx.fillStyle = '#64748b';
    ctx.font = '22px "Segoe UI", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('LocalShelf Cinema Archive · Offline Subtitle Quote Card', 80, 1292);

    const a = document.createElement('a');
    a.download = `localshelf_quote_${quote.film.replace(/[^a-zA-Z0-9\u4e00-\u9fff]+/g, '_')}.png`;
    a.href = canvas.toDataURL('image/png');
    a.click();
  };

  return (
    <div className="space-y-6">
      {/* Studio Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Quote className="w-6 h-6 text-sky-400" />
            <h2 className="text-xl font-bold text-white tracking-tight">台词原声与金句工坊 (Subtitle Dialogue Studio)</h2>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            SQLite FTS5 全库 SRT/ASS 字幕毫秒级检索 · 定位时间轴唤起播放 · 高清金句海报 PNG 离线导出
          </p>
        </div>

        {/* Full-Library FTS5 Subtitle Search Input */}
        <div className="relative w-full md:w-96">
          {searching ? (
            <Loader2 className="w-4 h-4 text-sky-400 animate-spin absolute left-3 top-2.5" />
          ) : (
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          )}
          <input
            type="text"
            placeholder="全文检索本地所有 SRT/ASS 字幕台词、电影名..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-9 pr-4 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-500 transition-colors select-text"
          />
        </div>
      </div>

      {toast && (
        <div className="px-4 py-2 rounded-xl bg-sky-500/15 border border-sky-500/30 text-xs text-sky-300">
          {toast}
        </div>
      )}

      {searchQuery.trim() && ftsQuotes !== null && (
        <div className="text-xs text-slate-400 flex items-center justify-between">
          <span>
            FTS5 全库字幕检索「<span className="text-sky-300 font-semibold">{searchQuery}</span>」共命中{' '}
            <span className="text-white font-mono font-bold">{displayedQuotes.length}</span> 条台词
          </span>
          <button onClick={() => setSearchQuery('')} className="text-sky-400 hover:text-sky-300">
            清除检索
          </button>
        </div>
      )}

      {/* Quote Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {displayedQuotes.map((quote) => (
          <div
            key={quote.id}
            className="group relative bg-slate-900/70 border border-slate-800 rounded-2xl overflow-hidden shadow-2xl flex flex-col justify-between hover:border-sky-500/50 hover:shadow-sky-500/10 transition-all duration-300"
          >
            {/* Backdrop Visual */}
            <div className="relative h-40 overflow-hidden">
              <QuotePoster
                src={quote.poster}
                alt={quote.film}
                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 opacity-60"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-slate-900 via-slate-900/60 to-transparent" />

              {/* Badges on poster */}
              <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-black/60 backdrop-blur-md text-sky-300 border border-sky-400/30 truncate">
                  {quote.badge}
                </span>

                <span className="flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono bg-black/60 backdrop-blur-md text-amber-300 border border-amber-400/30 shrink-0">
                  <Clock className="w-3 h-3 text-amber-400" />
                  {quote.timestamp}
                </span>
              </div>

              {/* Film Title on backdrop */}
              <div className="absolute bottom-2 left-4 right-4">
                <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                  <Film className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  <span className="truncate">{quote.film}</span>
                  {quote.year ? <span className="text-slate-400 font-normal shrink-0">({quote.year})</span> : null}
                </div>
                <div className="text-[11px] text-slate-300 font-medium truncate">{quote.speaker}</div>
              </div>
            </div>

            {/* Dialogue Text Content */}
            <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
              <div className="space-y-2">
                <p className="text-sm font-semibold text-slate-100 leading-relaxed italic">
                  {quote.textZh ? `“${quote.textZh}”` : `"${quote.textEn}"`}
                </p>
                {quote.textZh && quote.textEn ? (
                  <p className="text-xs text-slate-400 leading-relaxed font-serif">"{quote.textEn}"</p>
                ) : null}
              </div>

              {/* Action Buttons */}
              <div className="pt-3 border-t border-slate-800 flex items-center justify-between gap-1.5 text-xs">
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setSelectedQuote(quote)}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-500/10 text-sky-300 hover:bg-sky-500/20 transition-colors font-medium text-[11px]"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                    海报卡
                  </button>
                  {quote.resourceId && (
                    <button
                      onClick={() => playAtTimestamp(quote)}
                      title={`跳转至 ${quote.timestamp} 播放原片`}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 transition-colors font-medium text-[11px]"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      此刻播放
                    </button>
                  )}
                </div>

                <button
                  onClick={() => handleCopy(quote)}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors text-[11px]"
                >
                  {copiedId === quote.id ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-emerald-400">已复制</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>复制</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        ))}
        {displayedQuotes.length === 0 && (
          <div className="col-span-full py-12 text-center text-sm text-slate-500">
            没有匹配「{searchQuery}」的本地字幕台词。
          </div>
        )}
      </div>

      {/* Quote Poster Card Modal */}
      {selectedQuote && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setSelectedQuote(null)}
        >
          <div
            className="bg-slate-950 border border-slate-700 max-w-lg w-full rounded-3xl p-6 shadow-2xl space-y-6 relative"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Card Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-amber-400" />
                <h3 className="text-sm font-bold text-white">影视金句原声海报卡片</h3>
              </div>
              <button
                onClick={() => setSelectedQuote(null)}
                className="text-slate-400 hover:text-white text-xs px-2 py-1 rounded-lg bg-slate-900 border border-slate-800"
              >
                关闭
              </button>
            </div>

            {/* Poster Card Preview */}
            <div className="bg-gradient-to-b from-slate-900 to-black p-6 rounded-2xl border border-slate-800 shadow-inner space-y-6 text-center">
              <QuotePoster
                src={selectedQuote.poster}
                alt={selectedQuote.film}
                className="w-full h-44 object-cover rounded-xl shadow-md border border-slate-700/80"
              />

              <div className="space-y-3 px-2">
                <p className="text-base font-bold text-white leading-relaxed">
                  {selectedQuote.textZh ? `“${selectedQuote.textZh}”` : `"${selectedQuote.textEn}"`}
                </p>
                {selectedQuote.textZh && selectedQuote.textEn ? (
                  <p className="text-xs text-slate-400 leading-relaxed font-serif italic">"{selectedQuote.textEn}"</p>
                ) : null}
              </div>

              <div className="pt-4 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-400 px-2">
                <div className="text-left">
                  <div className="font-bold text-slate-200">{selectedQuote.speaker}</div>
                  <div className="text-[10px] text-slate-500">
                    {selectedQuote.film}{selectedQuote.year ? ` (${selectedQuote.year})` : ''}
                  </div>
                </div>

                <div className="font-mono text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20">
                  {selectedQuote.timestamp}
                </div>
              </div>
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-end gap-2">
              <button
                onClick={() => handleCopy(selectedQuote)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs transition-colors flex items-center gap-1.5"
              >
                <Copy className="w-4 h-4" />
                复制台词
              </button>
              <button
                onClick={() => downloadPosterPng(selectedQuote)}
                className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-black font-bold text-xs transition-colors flex items-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                导出高清海报 PNG
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
export default SubtitleDialogueStudio;
