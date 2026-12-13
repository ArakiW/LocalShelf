import React, { useMemo, useState } from 'react';
import { Layers, Film, Award, Sparkles, User, Clapperboard, Search } from 'lucide-react';

interface CreatorWork {
  assetId?: string;
  title: string;
  kind?: string;
  year?: number | null;
  quality?: string | null;
  hdr?: string | null;
  edition?: string | null;
  poster?: string | null;
  genres?: string[];
}

interface Creator {
  name: string;
  role: string;
  worksCount: number;
  topGenres: string[];
  notableWorks: string[];
  works?: CreatorWork[];
}

interface Props {
  creators?: Creator[];
}

const DEFAULT_CREATORS: Creator[] = [
  {
    name: 'Christopher Nolan (克里斯托弗·诺兰)',
    role: 'Director / 导演',
    worksCount: 4,
    topGenres: ['Sci-Fi / 科幻', 'Mystery / 悬疑', 'Drama / 剧情'],
    notableWorks: ['Interstellar (星际穿越)', 'Inception (盗梦空间)', 'Oppenheimer (奥本海默)', 'Tenet (信条)'],
    works: [
      { title: 'Interstellar (星际穿越)', year: 2014, quality: '4K', hdr: 'HDR10', edition: 'IMAX Edition', genres: ['Sci-Fi'] },
      { title: 'Inception (盗梦空间)', year: 2010, quality: '4K', hdr: 'HDR10', edition: 'BluRay Remux', genres: ['Sci-Fi', 'Mystery'] },
      { title: 'Oppenheimer (奥本海默)', year: 2023, quality: '4K', hdr: 'Dolby Vision', edition: 'IMAX 70mm', genres: ['Drama'] },
      { title: 'Tenet (信条)', year: 2020, quality: '4K', hdr: 'HDR10', edition: 'UHD Remux', genres: ['Sci-Fi'] },
    ],
  },
  {
    name: 'Denis Villeneuve (丹尼斯·维伦纽瓦)',
    role: 'Director / 导演',
    worksCount: 4,
    topGenres: ['Sci-Fi / 科幻', 'Cyberpunk / 赛博朋克', 'Drama / 剧情'],
    notableWorks: ['Blade Runner 2049 (银翼杀手2049)', 'Dune (沙丘)', 'Arrival (降临)', 'Sicario (边境杀手)'],
    works: [
      { title: 'Blade Runner 2049 (银翼杀手2049)', year: 2017, quality: '4K', hdr: 'HDR10', edition: 'Director Cut', genres: ['Cyberpunk'] },
      { title: 'Dune (沙丘)', year: 2021, quality: '4K', hdr: 'Dolby Vision', edition: 'IMAX', genres: ['Sci-Fi'] },
      { title: 'Arrival (降临)', year: 2016, quality: '4K', hdr: 'HDR10', edition: 'UHD', genres: ['Sci-Fi'] },
      { title: 'Sicario (边境杀手)', year: 2015, quality: '1080P', edition: 'BluRay', genres: ['Drama'] },
    ],
  },
];

export const CinematicKnowledgeGraph: React.FC<Props> = ({ creators = DEFAULT_CREATORS }) => {
  const [query, setQuery] = useState('');
  const [selectedName, setSelectedName] = useState<string | undefined>(creators[0]?.name);
  const [activeWorkTitle, setActiveWorkTitle] = useState<string | null>(null);

  const filteredCreators = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return creators;
    return creators.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.topGenres.some((g) => g.toLowerCase().includes(q)) ||
        c.notableWorks.some((w) => w.toLowerCase().includes(q))
    );
  }, [creators, query]);

  const selectedCreator =
    filteredCreators.find((c) => c.name === selectedName) || filteredCreators[0] || creators[0];

  if (!selectedCreator) {
    return <div className="text-sm text-slate-400">本地 NFO 元数据中尚未解析到导演或制作公司信息。</div>;
  }

  const worksList: CreatorWork[] =
    selectedCreator.works && selectedCreator.works.length > 0
      ? selectedCreator.works
      : selectedCreator.notableWorks.map((title) => ({ title }));

  const genres = selectedCreator.topGenres.filter((g) => g && g !== '—').slice(0, 4);

  // Build radial SVG constellation positions (center creator + inner genres ring + outer works ring)
  const cx = 310;
  const cy = 155;
  const workNodes = worksList.slice(0, 8).map((w, idx, arr) => {
    const angle = (idx / Math.max(1, arr.length)) * Math.PI * 2 - Math.PI / 2;
    const rx = 215;
    const ry = 112;
    return {
      work: w,
      x: cx + Math.cos(angle) * rx,
      y: cy + Math.sin(angle) * ry,
    };
  });
  const genreNodes = genres.map((g, idx, arr) => {
    const angle = (idx / Math.max(1, arr.length)) * Math.PI * 2 + Math.PI / 4;
    return {
      label: g,
      x: cx + Math.cos(angle) * 105,
      y: cy + Math.sin(angle) * 62,
    };
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Layers className="w-6 h-6 text-indigo-400" />
            <h2 className="text-xl font-bold text-white tracking-tight">影视分类宇宙与知识图谱 (Cinematic Knowledge Graph)</h2>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            基于本地 NFO 实时构建的导演 · 制作公司 · 流派 · 本地实盘作品拓扑星图
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="筛选导演、片厂、作品..."
              className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white w-56 focus:outline-none focus:border-indigo-400 select-text"
            />
          </div>
          <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-indigo-500/10 text-indigo-300 border border-indigo-500/20 flex items-center gap-1.5 shrink-0">
            <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
            {creators.length} 节点
          </span>
        </div>
      </div>

      {/* Main Graph Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Creator List */}
        <div className="lg:col-span-4 space-y-3">
          <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
            <User className="w-4 h-4 text-indigo-400" />
            核心创作者网络 ({filteredCreators.length})
          </h3>

          <div className="space-y-2.5 max-h-[600px] overflow-y-auto pr-1">
            {filteredCreators.map((creator) => {
              const isSelected = creator.name === selectedCreator.name;
              return (
                <div
                  key={creator.name}
                  onClick={() => {
                    setSelectedName(creator.name);
                    setActiveWorkTitle(null);
                  }}
                  className={`p-3.5 rounded-2xl border cursor-pointer transition-all ${
                    isSelected
                      ? 'bg-slate-900 border-indigo-500/60 shadow-lg shadow-indigo-500/10'
                      : 'bg-slate-900/40 border-slate-800/80 hover:bg-slate-900/80 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-sm font-bold text-white truncate">{creator.name}</span>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700 shrink-0">
                      {creator.role.split('/')[0].trim()}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1 mb-2">
                    {creator.topGenres.slice(0, 3).map((g, i) => (
                      <span key={i} className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-300 border border-indigo-500/20">
                        {g}
                      </span>
                    ))}
                  </div>

                  <div className="text-[11px] text-slate-400 flex items-center gap-2">
                    <Clapperboard className="w-3.5 h-3.5 text-slate-500" />
                    <span>本地收录 {creator.worksCount} 部作品</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Creator Constellation SVG + Real Works Metadata */}
        <div className="lg:col-span-8 bg-slate-900/60 border border-slate-800 rounded-2xl p-6 shadow-2xl space-y-5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-4">
            <div className="min-w-0">
              <span className="text-xs font-mono text-indigo-400 uppercase tracking-widest">
                {selectedCreator.role}
              </span>
              <h3 className="text-2xl font-extrabold text-white mt-1 truncate">
                {selectedCreator.name}
              </h3>
            </div>
            <div className="px-3 py-1 rounded-xl bg-indigo-500/20 border border-indigo-500/30 text-indigo-300 text-xs font-bold flex items-center gap-1.5 shrink-0">
              <Award className="w-4 h-4 text-indigo-400" />
              {selectedCreator.worksCount} 部关联作品
            </div>
          </div>

          {/* Interactive SVG Constellation Relationship Graph */}
          <div className="rounded-2xl bg-slate-950/90 border border-slate-800 p-2 overflow-hidden">
            <svg viewBox="0 0 620 310" className="w-full h-64 select-none">
              <defs>
                <radialGradient id="lsGraphGlow" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="rgba(99,102,241,0.28)" />
                  <stop offset="100%" stopColor="rgba(15,23,42,0)" />
                </radialGradient>
              </defs>
              <rect width="620" height="310" fill="url(#lsGraphGlow)" />

              {/* Orbital guides */}
              <ellipse cx={cx} cy={cy} rx={105} ry={62} fill="none" stroke="rgba(99,102,241,0.18)" strokeDasharray="3 4" />
              <ellipse cx={cx} cy={cy} rx={215} ry={112} fill="none" stroke="rgba(56,189,248,0.15)" strokeDasharray="4 6" />

              {/* Spokes to genres */}
              {genreNodes.map((g, i) => (
                <line key={`gl-${i}`} x1={cx} y1={cy} x2={g.x} y2={g.y} stroke="rgba(129,140,248,0.35)" strokeWidth="1.2" />
              ))}

              {/* Spokes to works */}
              {workNodes.map((n, i) => {
                const isAct = activeWorkTitle === n.work.title;
                return (
                  <line
                    key={`wl-${i}`}
                    x1={cx}
                    y1={cy}
                    x2={n.x}
                    y2={n.y}
                    stroke={isAct ? 'rgba(56,189,248,0.9)' : 'rgba(56,189,248,0.28)'}
                    strokeWidth={isAct ? 2.2 : 1.2}
                  />
                );
              })}

              {/* Genre pills */}
              {genreNodes.map((g, i) => (
                <g key={`gn-${i}`}>
                  <circle cx={g.x} cy={g.y} r="5" fill="#818cf8" />
                  <text x={g.x} y={g.y - 9} textAnchor="middle" fill="#a5b4fc" fontSize="9.5" fontWeight="600">
                    {g.label.split('/')[0].trim().slice(0, 16)}
                  </text>
                </g>
              ))}

              {/* Work nodes */}
              {workNodes.map((n, i) => {
                const isAct = activeWorkTitle === n.work.title;
                return (
                  <g
                    key={`wn-${i}`}
                    onClick={() => setActiveWorkTitle(isAct ? null : n.work.title)}
                    className="cursor-pointer"
                  >
                    <circle
                      cx={n.x}
                      cy={n.y}
                      r={isAct ? 10 : 7.5}
                      fill={isAct ? '#38bdf8' : '#0f172a'}
                      stroke={isAct ? '#e0f2fe' : '#38bdf8'}
                      strokeWidth="2"
                    />
                    <text
                      x={n.x}
                      y={n.y > cy ? n.y + 19 : n.y - 13}
                      textAnchor="middle"
                      fill={isAct ? '#ffffff' : '#cbd5e1'}
                      fontSize="10.5"
                      fontWeight={isAct ? '700' : '500'}
                    >
                      {n.work.title.length > 18 ? `${n.work.title.slice(0, 17)}…` : n.work.title}
                    </text>
                  </g>
                );
              })}

              {/* Center Creator Node */}
              <g>
                <circle cx={cx} cy={cy} r="34" fill="#1e1b4b" stroke="#818cf8" strokeWidth="2.5" />
                <text x={cx} y={cy + 3} textAnchor="middle" fill="#ffffff" fontSize="9.5" fontWeight="800">
                  {(() => {
                    const base = selectedCreator.name.split('(')[0].trim();
                    const parts = base.split(/\s+/);
                    const lbl = base.length <= 12 ? base : parts.length >= 2 ? parts[parts.length - 1] : base.slice(0, 11) + '…';
                    return lbl;
                  })()}
                </text>
              </g>
            </svg>
          </div>

          {/* Connected Masterpieces with REAL Local Metadata */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <Film className="w-4 h-4 text-sky-400" />
              本地典藏作品清单 ({worksList.length})
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {worksList.map((work, idx) => {
                const isAct = activeWorkTitle === work.title;
                const specs = [
                  work.year ? String(work.year) : null,
                  work.quality || null,
                  work.hdr || null,
                  work.edition || null,
                ]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <div
                    key={`${work.title}-${idx}`}
                    onClick={() => setActiveWorkTitle(isAct ? null : work.title)}
                    className={`p-3.5 rounded-xl border transition-colors flex items-center gap-3 cursor-pointer ${
                      isAct
                        ? 'bg-sky-950/30 border-sky-400'
                        : 'bg-slate-950/70 border-slate-800/80 hover:border-indigo-500/40'
                    }`}
                  >
                    <div className="w-8 h-8 rounded-lg bg-indigo-500/20 flex items-center justify-center font-bold text-indigo-400 text-xs shrink-0">
                      #{idx + 1}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-white truncate">{work.title}</div>
                      <div className="text-[10px] text-slate-400 truncate">
                        {specs || (work.kind === 'series' ? '本地剧集/番剧' : '本地影视典藏')}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
export default CinematicKnowledgeGraph;
