import React, { useMemo, useState } from 'react';
import { Award, Clapperboard, Film, Layers, RotateCcw, Sparkles, User } from 'lucide-react';
import {
  Badge,
  Button,
  EmptyState,
  Panel,
  SearchInput,
  StudioHeader,
} from './ui';
import type { Creator, CreatorWork } from '../types';

interface Props {
  creators?: Creator[];
}

const DEFAULT_CREATORS: Creator[] = [
  {
    name: 'Christopher Nolan (克里斯托弗·诺兰)',
    role: 'Director / 导演',
    worksCount: 4,
    topGenres: ['Sci-Fi / 科幻', 'Mystery / 悬疑', 'Drama / 剧情'],
    notableWorks: [
      'Interstellar (星际穿越)',
      'Inception (盗梦空间)',
      'Oppenheimer (奥本海默)',
      'Tenet (信条)',
    ],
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
    notableWorks: [
      'Blade Runner 2049 (银翼杀手2049)',
      'Dune (沙丘)',
      'Arrival (降临)',
      'Sicario (边境杀手)',
    ],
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
    return (
      <div className="space-y-4">
        <StudioHeader
          icon={Layers}
          title="影视分类宇宙与知识图谱"
          subtitleEn="Cinematic Knowledge Graph"
          description="基于本地 NFO 实时构建的导演 · 制作公司 · 流派 · 本地实盘作品拓扑星图"
        />
        <EmptyState
          icon={<Layers className="w-5 h-5" />}
          title="尚未解析到导演或制作公司信息"
          description="挂载包含 Kodi NFO 元数据的本地影视目录后，系统会自动构建创作者与作品关系拓扑。"
        />
      </div>
    );
  }

  const worksList: CreatorWork[] =
    selectedCreator.works && selectedCreator.works.length > 0
      ? selectedCreator.works
      : selectedCreator.notableWorks.map((title) => ({ title }));

  const genres = selectedCreator.topGenres.filter((g) => g && g !== '—').slice(0, 4);

  // Radial SVG constellation coordinates (center creator + inner genres + outer works)
  const cx = 310;
  const cy = 155;
  const workNodes = worksList.slice(0, 8).map((w, idx, arr) => {
    const angle = (idx / Math.max(1, arr.length)) * Math.PI * 2 - Math.PI / 2;
    return {
      work: w,
      x: cx + Math.cos(angle) * 215,
      y: cy + Math.sin(angle) * 112,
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

  const centerLabel = (() => {
    const base = selectedCreator.name.split('(')[0].trim();
    const parts = base.split(/\s+/);
    if (base.length <= 12) return base;
    if (parts.length >= 2) return parts[parts.length - 1];
    return `${base.slice(0, 11)}…`;
  })();

  return (
    <div className="space-y-4">
      <StudioHeader
        icon={Layers}
        title="影视分类宇宙与知识图谱"
        subtitleEn="Cinematic Knowledge Graph"
        description="基于本地 NFO 实时构建的导演 · 制作公司 · 流派 · 本地实盘作品拓扑星图"
        actions={
          <>
            <SearchInput
              value={query}
              onChange={setQuery}
              placeholder="筛选导演、片厂、作品..."
              className="w-56"
            />
            <Badge
              tone="accent"
              mono
              icon={<Sparkles className="w-3 h-3" aria-hidden="true" />}
            >
              {creators.length} 节点
            </Badge>
          </>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Creator List */}
        <Panel
          variant="surface"
          padding="md"
          className="lg:col-span-4 flex flex-col"
          icon={<User className="w-4 h-4 text-accent" />}
          title={`核心创作者网络 (${filteredCreators.length})`}
        >
          {filteredCreators.length === 0 ? (
            <EmptyState
              compact
              icon={<User className="w-4 h-4" />}
              title="无匹配创作者"
              action={
                <Button
                  variant="secondary"
                  size="xs"
                  leftIcon={<RotateCcw className="w-3 h-3" />}
                  onClick={() => setQuery('')}
                >
                  重置筛选
                </Button>
              }
            />
          ) : (
            <div className="space-y-2 max-h-[580px] overflow-y-auto pr-1">
              {filteredCreators.map((creator) => {
                const isSelected = creator.name === selectedCreator.name;
                return (
                  <button
                    key={creator.name}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setSelectedName(creator.name);
                      setActiveWorkTitle(null);
                    }}
                    className={`w-full text-left p-3 rounded-xl border transition-colors duration-150 ease-studio ${
                      isSelected
                        ? 'bg-accent-tint border-accent-border'
                        : 'bg-inset border-border-subtle hover:bg-elevated hover:border-border-default'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="text-[13px] font-semibold text-ink-primary truncate">
                        {creator.name}
                      </span>
                      <Badge tone="neutral" size="xs" mono>
                        {creator.role.split('/')[0].trim()}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap gap-1 mb-2">
                      {creator.topGenres.slice(0, 3).map((g, i) => (
                        <Badge key={i} tone={isSelected ? 'accent' : 'neutral'} size="xs">
                          {g}
                        </Badge>
                      ))}
                    </div>

                    <div className="text-[11px] text-ink-muted flex items-center gap-1.5 tabular-nums">
                      <Clapperboard className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>本地收录 {creator.worksCount} 部作品</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </Panel>

        {/* Constellation SVG + Local Works Grid */}
        <Panel variant="surface" padding="lg" className="lg:col-span-8 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle pb-4">
            <div className="min-w-0">
              <div className="text-[11px] font-mono text-accent uppercase tracking-wider">
                {selectedCreator.role}
              </div>
              <h2 className="text-lg font-semibold text-ink-primary mt-0.5 truncate select-text">
                {selectedCreator.name}
              </h2>
            </div>
            <Badge
              tone="accent"
              mono
              icon={<Award className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              {selectedCreator.worksCount} 部关联作品
            </Badge>
          </div>

          {/* Interactive Keyboard-Accessible SVG Constellation Graph */}
          <div className="rounded-xl bg-inset border border-border-subtle p-2 overflow-hidden">
            <svg
              viewBox="0 0 620 310"
              role="img"
              aria-label={`${selectedCreator.name} 作品关系星图`}
              className="w-full h-64 select-none"
            >
              <defs>
                <radialGradient id="lsGraphGlow" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="rgba(56,189,248,0.18)" />
                  <stop offset="100%" stopColor="rgba(12,16,23,0)" />
                </radialGradient>
              </defs>
              <rect width="620" height="310" fill="url(#lsGraphGlow)" />

              {/* Orbital guides */}
              <ellipse
                cx={cx}
                cy={cy}
                rx={105}
                ry={62}
                fill="none"
                stroke="rgba(148,163,184,0.18)"
                strokeDasharray="3 4"
              />
              <ellipse
                cx={cx}
                cy={cy}
                rx={215}
                ry={112}
                fill="none"
                stroke="rgba(56,189,248,0.18)"
                strokeDasharray="4 6"
              />

              {/* Spokes to genres */}
              {genreNodes.map((g, i) => (
                <line
                  key={`gl-${i}`}
                  x1={cx}
                  y1={cy}
                  x2={g.x}
                  y2={g.y}
                  stroke="rgba(139,155,176,0.32)"
                  strokeWidth="1.2"
                />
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
                    stroke={isAct ? 'rgba(56,189,248,0.92)' : 'rgba(56,189,248,0.28)'}
                    strokeWidth={isAct ? 2.2 : 1.2}
                  />
                );
              })}

              {/* Genre nodes */}
              {genreNodes.map((g, i) => (
                <g key={`gn-${i}`}>
                  <circle cx={g.x} cy={g.y} r="4.5" fill="#8b9bb0" />
                  <text
                    x={g.x}
                    y={g.y - 9}
                    textAnchor="middle"
                    fill="#cbd5e1"
                    fontSize="10"
                    fontWeight="600"
                  >
                    {g.label.split('/')[0].trim().slice(0, 16)}
                  </text>
                </g>
              ))}

              {/* Interactive Work nodes */}
              {workNodes.map((n, i) => {
                const isAct = activeWorkTitle === n.work.title;
                const toggleNode = () => setActiveWorkTitle(isAct ? null : n.work.title);
                return (
                  <g
                    key={`wn-${i}`}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isAct}
                    aria-label={n.work.title}
                    onClick={toggleNode}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleNode();
                      }
                    }}
                    className="cursor-pointer outline-none"
                  >
                    <circle
                      cx={n.x}
                      cy={n.y}
                      r={isAct ? 10 : 7.5}
                      fill={isAct ? '#38bdf8' : '#141923'}
                      stroke={isAct ? '#f1f5f9' : '#38bdf8'}
                      strokeWidth="2"
                    />
                    <text
                      x={n.x}
                      y={n.y > cy ? n.y + 19 : n.y - 13}
                      textAnchor="middle"
                      fill={isAct ? '#f1f5f9' : '#cbd5e1'}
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
                <circle cx={cx} cy={cy} r="34" fill="#141923" stroke="#38bdf8" strokeWidth="2" />
                <text
                  x={cx}
                  y={cy + 3.5}
                  textAnchor="middle"
                  fill="#f1f5f9"
                  fontSize="10"
                  fontWeight="700"
                >
                  {centerLabel}
                </text>
              </g>
            </svg>
          </div>

          {/* Connected Local Works */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-ink-secondary flex items-center gap-1.5">
              <Film className="w-4 h-4 text-accent" aria-hidden="true" />
              <span>本地典藏作品清单 ({worksList.length})</span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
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
                  <button
                    key={`${work.title}-${idx}`}
                    type="button"
                    aria-pressed={isAct}
                    onClick={() => setActiveWorkTitle(isAct ? null : work.title)}
                    className={`w-full text-left p-3 rounded-xl border transition-colors duration-150 ease-studio flex items-center gap-3 ${
                      isAct
                        ? 'bg-accent-tint border-accent-border'
                        : 'bg-inset border-border-subtle hover:bg-elevated hover:border-border-default'
                    }`}
                  >
                    <div
                      className={`w-8 h-8 rounded-lg flex items-center justify-center font-mono font-semibold text-xs shrink-0 tabular-nums border ${
                        isAct
                          ? 'bg-accent text-accent-ink border-transparent'
                          : 'bg-elevated text-accent border-border-subtle'
                      }`}
                    >
                      #{idx + 1}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-ink-primary truncate">
                        {work.title}
                      </div>
                      <div className="text-[11px] text-ink-muted truncate mt-0.5 tabular-nums">
                        {specs || (work.kind === 'series' ? '本地剧集 / 番剧' : '本地影视典藏')}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
};

export default CinematicKnowledgeGraph;
