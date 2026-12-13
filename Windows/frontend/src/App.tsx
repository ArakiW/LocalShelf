import React, { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import { apiGet, apiUrl } from './api';
import {
  Film,
  Camera,
  Bird,
  HardDrive,
  Search,
  ShieldCheck,
  Cpu,
  Music,
  Quote,
  Layers,
  Globe,
  Sliders,
  Cloud,
  Tv,
  PanelLeft,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  X,
  Loader2,
} from 'lucide-react';
import { HybridSearchModal } from './components/HybridSearchModal';
import type { MusicController, NowPlayingState } from './components/LocalMusicStudio';

// Code-split heavy studios via React.lazy for instant cold start & clean Vite chunks
const TactileCinemaRail = lazy(() => import('./components/TactileCinemaRail').then((m) => ({ default: m.TactileCinemaRail })));
const PhotobookWorkbench = lazy(() => import('./components/PhotobookWorkbench').then((m) => ({ default: m.PhotobookWorkbench })));
const BioCLIPBirdStudio = lazy(() => import('./components/BioCLIPBirdStudio').then((m) => ({ default: m.BioCLIPBirdStudio })));
const DriveManager = lazy(() => import('./components/DriveManager').then((m) => ({ default: m.DriveManager })));
const LocalMusicStudio = lazy(() => import('./components/LocalMusicStudio').then((m) => ({ default: m.LocalMusicStudio })));
const SubtitleDialogueStudio = lazy(() => import('./components/SubtitleDialogueStudio').then((m) => ({ default: m.SubtitleDialogueStudio })));
const CinematicKnowledgeGraph = lazy(() => import('./components/CinematicKnowledgeGraph').then((m) => ({ default: m.CinematicKnowledgeGraph })));
const TravelFootprintMap = lazy(() => import('./components/TravelFootprintMap').then((m) => ({ default: m.TravelFootprintMap })));
const MediaTranscoder = lazy(() => import('./components/MediaTranscoder').then((m) => ({ default: m.MediaTranscoder })));
const ImmichCloudManager = lazy(() => import('./components/ImmichCloudManager').then((m) => ({ default: m.ImmichCloudManager })));
const AnimeSeriesRail = lazy(() => import('./components/AnimeSeriesRail').then((m) => ({ default: m.AnimeSeriesRail })));

const SEARCH_KIND_TAB: Record<string, StudioSection> = {
  film: 'cinema',
  quote: 'quotes',
  series: 'anime',
  album: 'music',
  photo: 'photos',
  bird: 'birds',
};

export type StudioSection =
  | 'cinema'
  | 'anime'
  | 'quotes'
  | 'graph'
  | 'photos'
  | 'birds'
  | 'travel'
  | 'music'
  | 'transcoder'
  | 'cloud'
  | 'drives';

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<StudioSection>('cinema');
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(true);
  const [isSearchOpen, setIsSearchOpen] = useState<boolean>(false);
  const [libraryData, setLibraryData] = useState<any>({
    films: [],
    photos: [],
    anime: [],
    music: [],
    quotes: [],
    creators: [],
    travelPins: [],
    birdTravelPins: [],
    transcodePresets: [],
    networkServers: [],
  });
  const [drives, setDrives] = useState<any[]>([]);
  const [engineStatus, setEngineStatus] = useState<any>({ status: 'CONNECTING' });

  // Cross-studio deep-link states & Persistent Hi-Res Music Mini-Player
  const [pendingBirdAssetId, setPendingBirdAssetId] = useState<string | null>(null);
  const [pendingTranscodeItem, setPendingTranscodeItem] = useState<{
    resourceId: string;
    assetId: string;
    title: string;
    presetId?: string;
  } | null>(null);
  const [musicMounted, setMusicMounted] = useState(false);
  const [nowPlaying, setNowPlaying] = useState<NowPlayingState | null>(null);
  const musicCtrlRef = useRef<MusicController | null>(null);

  useEffect(() => {
    if (activeTab === 'music' && !musicMounted) setMusicMounted(true);
  }, [activeTab, musicMounted]);

  const reloadStatus = useCallback(() => {
    apiGet<any>('/api/status')
      .then(setEngineStatus)
      .catch(() => setEngineStatus({ status: 'OFFLINE' }));
  }, []);

  const reloadLibrary = useCallback(() => {
    apiGet<any>('/api/library').then(setLibraryData).catch(() => {});
    apiGet<any[]>('/api/drives').then(setDrives).catch(() => setDrives([]));
    reloadStatus();
  }, [reloadStatus]);

  useEffect(() => {
    reloadLibrary();
    const timer = setInterval(() => {
      apiGet<any>('/api/status')
        .then((data) => {
          setEngineStatus(data);
          clearInterval(timer);
          reloadLibrary();
        })
        .catch(() => setEngineStatus({ status: 'OFFLINE' }));
    }, 3000);
    apiGet<any>('/api/status').then(() => clearInterval(timer)).catch(() => {});
    return () => clearInterval(timer);
  }, [reloadLibrary]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const jumpToBirdStudio = useCallback((assetId: string) => {
    setPendingBirdAssetId(assetId);
    setActiveTab('birds');
  }, []);

  const jumpToTranscoder = useCallback((item: { resourceId: string; assetId: string; title: string; presetId?: string }) => {
    setPendingTranscodeItem(item);
    setActiveTab('transcoder');
  }, []);

  const sampleSet = new Set<string>(libraryData.sampleCategories || []);
  const badge = (key: string, n?: number) => (sampleSet.has(key) ? 'sample' : String(n ?? 0));
  const online = engineStatus.status === 'ONLINE';
  const birdSpeciesCount = engineStatus.birdSummary?.uniqueSpecies ?? 0;

  return (
    <div className="flex flex-col h-screen w-screen bg-[#090d16] text-slate-100 overflow-hidden select-none">
      {/* Top Header */}
      <header className="h-14 border-b border-slate-800/80 bg-slate-950/70 backdrop-blur-md px-5 flex items-center justify-between shrink-0 z-20">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setIsSidebarOpen(!isSidebarOpen)}
            className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white border border-slate-800 transition-colors"
            title="Toggle Sidebar Navigation"
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-gradient-to-tr from-sky-600 to-emerald-500 flex items-center justify-center font-black text-white text-xs shadow-md shadow-sky-500/20">
              LS
            </div>
            <div className="flex items-baseline gap-2">
              <span className="font-extrabold text-sm tracking-tight text-white">LocalShelf</span>
              <span className="text-[10px] uppercase font-bold tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 hidden sm:inline-block">
                v{engineStatus.version || '1.4.0'} Pro
              </span>
            </div>
          </div>
        </div>

        {/* Top Quick Category Pill Selector (shown on ultra-wide viewports where sidebar + pills fit on 1 line) */}
        <div className="hidden 2xl:flex items-center gap-1 bg-slate-900/80 border border-slate-800 p-1 rounded-xl">
          {[
            { id: 'cinema' as StudioSection, label: '电影', icon: Film, active: 'bg-sky-500 text-black' },
            { id: 'anime' as StudioSection, label: '动漫', icon: Tv, active: 'bg-rose-500 text-black' },
            { id: 'quotes' as StudioSection, label: '台词金句', icon: Quote, active: 'bg-sky-400 text-black' },
            { id: 'graph' as StudioSection, label: '知识图谱', icon: Layers, active: 'bg-indigo-500 text-white' },
            { id: 'photos' as StudioSection, label: '相册RAW', icon: Camera, active: 'bg-sky-500 text-black' },
            { id: 'birds' as StudioSection, label: '鸟类AI', icon: Bird, active: 'bg-emerald-500 text-black' },
            { id: 'travel' as StudioSection, label: '足迹地图', icon: Globe, active: 'bg-emerald-500 text-black' },
            { id: 'music' as StudioSection, label: '黑胶音乐', icon: Music, active: 'bg-amber-400 text-black' },
            { id: 'transcoder' as StudioSection, label: '转码', icon: Sliders, active: 'bg-orange-500 text-black' },
            { id: 'cloud' as StudioSection, label: '私有云', icon: Cloud, active: 'bg-cyan-500 text-black' },
            { id: 'drives' as StudioSection, label: '硬盘仓', icon: HardDrive, active: 'bg-sky-500 text-black' },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-all ${
                  activeTab === item.id ? `${item.active} shadow-md` : 'text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Search Button */}
        <div className="flex items-center gap-3">
          <button
            onClick={() => setIsSearchOpen(true)}
            className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs text-slate-400 hover:text-white transition-colors"
          >
            <Search className="w-3.5 h-3.5 text-sky-400" />
            <span>全局搜索...</span>
            <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-slate-400 border border-slate-700">
              Ctrl+K
            </kbd>
          </button>
        </div>
      </header>

      {/* Main Container: Sidebar + Workspace */}
      <div className="flex-1 flex overflow-hidden">
        {isSidebarOpen && (
          <aside className="w-64 border-r border-slate-800/80 bg-slate-950/90 backdrop-blur-md p-4 flex flex-col justify-between shrink-0 overflow-y-auto">
            <div className="space-y-5">
              {/* Category 1 */}
              <div className="space-y-1">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest px-2.5">
                  影视典藏 (Cinema &amp; TV)
                </span>
                <button
                  onClick={() => setActiveTab('cinema')}
                  className={`w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors ${
                    activeTab === 'cinema' ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30' : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-2.5"><Film className="w-4 h-4 text-sky-400" /><span>电影原盘 (Cinema)</span></div>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">{badge('films', libraryData.counts?.films)}</span>
                </button>
                <button
                  onClick={() => setActiveTab('anime')}
                  className={`w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors ${
                    activeTab === 'anime' ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30' : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-2.5"><Tv className="w-4 h-4 text-rose-400" /><span>动漫追番 (Series)</span></div>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-300 border border-rose-500/20">{badge('anime', libraryData.counts?.series)}</span>
                </button>
                <button
                  onClick={() => setActiveTab('quotes')}
                  className={`w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors ${
                    activeTab === 'quotes' ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30' : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-2.5"><Quote className="w-4 h-4 text-sky-400" /><span>台词原声金句工坊</span></div>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">{badge('quotes', libraryData.counts?.quotes)}</span>
                </button>
                <button
                  onClick={() => setActiveTab('graph')}
                  className={`w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors ${
                    activeTab === 'graph' ? 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30' : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-2.5"><Layers className="w-4 h-4 text-indigo-400" /><span>影视宇宙与知识图谱</span></div>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">拓扑</span>
                </button>
              </div>

              {/* Category 2 */}
              <div className="space-y-1">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest px-2.5">
                  摄影与鸟类生态 (Wildlife)
                </span>
                <button
                  onClick={() => setActiveTab('photos')}
                  className={`w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors ${
                    activeTab === 'photos' ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30' : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-2.5"><Camera className="w-4 h-4 text-sky-400" /><span>个人相册 &amp; RAW工坊</span></div>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">{badge('photos', libraryData.counts?.photos)}</span>
                </button>
                <button
                  onClick={() => setActiveTab('birds')}
                  className={`w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors ${
                    activeTab === 'birds' ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30' : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-2.5"><Bird className="w-4 h-4 text-emerald-400" /><span>BioCLIP 2++ 鸟类识别</span></div>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                    {birdSpeciesCount > 0 ? `${birdSpeciesCount}/325` : `${engineStatus.candidateVocabularySize || 325}种`}
                  </span>
                </button>
                <button
                  onClick={() => setActiveTab('travel')}
                  className={`w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors ${
                    activeTab === 'travel' ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30' : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-2.5"><Globe className="w-4 h-4 text-emerald-400" /><span>足迹与观鸟 GPS 地图</span></div>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">{badge('travelPins', libraryData.travelPins?.length)}</span>
                </button>
              </div>

              {/* Category 3 */}
              <div className="space-y-1">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest px-2.5">
                  黑胶与音乐 (Vinyl &amp; Audio)
                </span>
                <button
                  onClick={() => setActiveTab('music')}
                  className={`w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors ${
                    activeTab === 'music' ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30' : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-2.5"><Music className="w-4 h-4 text-amber-400" /><span>黑胶母带与音乐工坊</span></div>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20">{badge('music', libraryData.counts?.albums)}</span>
                </button>
              </div>

              {/* Category 4 */}
              <div className="space-y-1">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest px-2.5">
                  存储与专业工具 (Tools)
                </span>
                <button
                  onClick={() => setActiveTab('transcoder')}
                  className={`w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors ${
                    activeTab === 'transcoder' ? 'bg-orange-500/15 text-orange-300 border border-orange-500/30' : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0"><Sliders className="w-4 h-4 text-orange-400 shrink-0" /><span className="truncate">FFmpeg 硬件转码</span></div>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-orange-500/10 text-orange-300 border border-orange-500/20 shrink-0 whitespace-nowrap">
                    {(engineStatus.gpuTranscodeBackend || 'GPU').replace('NVIDIA ', '').replace('Intel ', '').replace('AMD ', '')}
                  </span>
                </button>
                <button
                  onClick={() => setActiveTab('cloud')}
                  className={`w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors ${
                    activeTab === 'cloud' ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30' : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-2.5"><Cloud className="w-4 h-4 text-cyan-400" /><span>私有云与 Immich 节点</span></div>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">API</span>
                </button>
                <button
                  onClick={() => setActiveTab('drives')}
                  className={`w-full px-3 py-2 rounded-xl text-xs font-semibold flex items-center justify-between transition-colors ${
                    activeTab === 'drives' ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30' : 'text-slate-400 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-2.5"><HardDrive className="w-4 h-4 text-sky-400" /><span>硬盘仓与库体检哨兵</span></div>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
                    {(typeof engineStatus.roots === 'number' ? engineStatus.roots : 0) + ' roots'}
                  </span>
                </button>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-800 space-y-1.5">
              <div className="flex items-center gap-2 text-[11px] text-emerald-400 font-semibold">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>ADR-001 只读保护生效</span>
              </div>
              <p className="text-[10px] text-slate-500 leading-tight">
                严禁对原始 NTFS 硬盘与 NAS 写入缓存或转码产物，杜绝数据修改与硬盘损耗。
              </p>
            </div>
          </aside>
        )}

        {/* Main Workspace Area */}
        <main className="flex-1 overflow-y-auto p-6 bg-radial from-slate-900/40 via-background to-background">
          <div className="w-full mx-auto px-2">
            <Suspense
              fallback={
                <div className="py-24 flex items-center justify-center gap-2 text-xs text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-sky-400" /> 正在载入工坊模块...
                </div>
              }
            >
              {activeTab === 'cinema' && (
                <TactileCinemaRail
                  films={libraryData.films || []}
                  onSendToTranscoder={jumpToTranscoder}
                  onLibraryChanged={reloadLibrary}
                />
              )}
              {activeTab === 'anime' && <AnimeSeriesRail series={libraryData.anime} />}
              {activeTab === 'quotes' && <SubtitleDialogueStudio quotes={libraryData.quotes} />}
              {activeTab === 'graph' && <CinematicKnowledgeGraph creators={libraryData.creators} />}
              {activeTab === 'photos' && (
                <PhotobookWorkbench
                  photos={libraryData.photos || []}
                  onIdentifyBird={jumpToBirdStudio}
                  onLibraryChanged={reloadLibrary}
                />
              )}
              {activeTab === 'birds' && (
                <BioCLIPBirdStudio
                  engineStatus={engineStatus}
                  onSaved={reloadLibrary}
                  initialAssetId={pendingBirdAssetId}
                  onClearInitialAsset={() => setPendingBirdAssetId(null)}
                />
              )}
              {activeTab === 'travel' && (
                <TravelFootprintMap
                  pins={libraryData.travelPins}
                  birdPins={libraryData.birdTravelPins}
                  onInspectBird={jumpToBirdStudio}
                />
              )}
              {musicMounted && (
                <div className={activeTab === 'music' ? '' : 'hidden'}>
                  <LocalMusicStudio
                    albums={libraryData.music}
                    onNowPlayingChange={setNowPlaying}
                    controllerRef={musicCtrlRef}
                  />
                </div>
              )}
              {activeTab === 'transcoder' && (
                <MediaTranscoder
                  presets={libraryData.transcodePresets}
                  pendingItem={pendingTranscodeItem}
                  onClearPending={() => setPendingTranscodeItem(null)}
                />
              )}
              {activeTab === 'cloud' && <ImmichCloudManager onLibraryChanged={reloadLibrary} />}
              {activeTab === 'drives' && (
                <DriveManager drives={drives} catalogDir={engineStatus.catalogDir} onLibraryChanged={reloadLibrary} />
              )}
            </Suspense>
          </div>
        </main>
      </div>

      {/* Persistent Cross-Studio Hi-Res Audio Mini-Player Bar */}
      {nowPlaying && activeTab !== 'music' && (
        <div className="h-12 border-t border-amber-500/30 bg-slate-950/95 backdrop-blur-md px-5 flex items-center justify-between gap-4 shrink-0 z-20">
          <button
            onClick={() => setActiveTab('music')}
            className="flex items-center gap-3 min-w-0 text-left hover:opacity-90"
            title="返回黑胶音乐工坊"
          >
            {nowPlaying.cover ? (
              <img
                src={apiUrl(nowPlaying.cover)}
                alt={nowPlaying.albumTitle}
                className={`w-8 h-8 rounded-full object-cover border border-amber-400/50 shrink-0 ${nowPlaying.isPlaying ? 'animate-spin' : ''}`}
                style={{ animationDuration: '5s' }}
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-amber-500/20 border border-amber-400/40 flex items-center justify-center shrink-0">
                <Music className="w-4 h-4 text-amber-400" />
              </div>
            )}
            <div className="min-w-0">
              <div className="text-xs font-bold text-white truncate">{nowPlaying.trackTitle}</div>
              <div className="text-[10px] text-slate-400 truncate">
                {nowPlaying.artist} · {nowPlaying.albumTitle} <span className="text-amber-300 font-mono">({nowPlaying.format})</span>
              </div>
            </div>
          </button>

          <div className="hidden md:flex flex-1 max-w-xs items-center gap-2">
            <div className="flex-1 h-1.5 bg-slate-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-amber-400 to-sky-400 rounded-full"
                style={{ width: `${nowPlaying.length ? Math.min(100, (nowPlaying.position / nowPlaying.length) * 100) : 0}%` }}
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => musicCtrlRef.current?.prev()}
              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300"
              title="上一首"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => musicCtrlRef.current?.togglePlay()}
              className="p-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-black font-bold"
              title={nowPlaying.isPlaying ? '暂停' : '播放'}
            >
              {nowPlaying.isPlaying ? <Pause className="w-3.5 h-3.5 fill-black" /> : <Play className="w-3.5 h-3.5 fill-black" />}
            </button>
            <button
              onClick={() => musicCtrlRef.current?.next()}
              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300"
              title="下一首"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => musicCtrlRef.current?.stop()}
              className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-900/50 text-slate-400 hover:text-rose-300 ml-1"
              title="停止并关闭迷你播放器"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Bottom Status Bar */}
      <footer className="h-8 border-t border-slate-800/80 bg-slate-950/80 px-5 flex items-center justify-between text-[11px] text-slate-400 shrink-0 select-none z-20 gap-3 overflow-hidden whitespace-nowrap">
        <div className="flex items-center gap-3 min-w-0 overflow-hidden">
          <span className={`flex items-center gap-1.5 font-medium shrink-0 ${online ? 'text-emerald-400' : 'text-rose-400'}`}>
            <span className={`w-2 h-2 rounded-full ${online ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'}`} />
            Engine: {engineStatus.status}
          </span>
          <span className="shrink-0">•</span>
          <span className="flex items-center gap-1 text-slate-300 truncate">
            <Cpu className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            {engineStatus.provider || '—'} · {engineStatus.candidateVocabularySize ?? '—'} 种
          </span>
          {engineStatus.ffmpegAvailable && (
            <>
              <span className="hidden lg:inline shrink-0">•</span>
              <span className="hidden lg:inline text-orange-300 font-mono shrink-0">FFmpeg: {engineStatus.gpuTranscodeBackend}</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <span className="flex items-center gap-1 text-sky-400 font-medium">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            ADR-001 Read-Only
          </span>
          <span className="hidden sm:inline">•</span>
          <span className="hidden sm:inline">LocalShelf v{engineStatus.version || '1.4.0'}</span>
        </div>
      </footer>

      <HybridSearchModal
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        onNavigate={(kind, assetId) => {
          if (kind === 'bird' && assetId) {
            jumpToBirdStudio(assetId);
            return;
          }
          if (SEARCH_KIND_TAB[kind]) setActiveTab(SEARCH_KIND_TAB[kind]);
        }}
      />
    </div>
  );
};

export default App;
