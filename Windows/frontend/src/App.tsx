import React, { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react';
import { Loader2 } from 'lucide-react';
import { apiGet, isAbortError } from './api';
import { FacetsProvider } from './hooks';
import { ToastProvider } from './components/ui';
import { AppHeader } from './components/shell/AppHeader';
import { SidebarNav } from './components/shell/SidebarNav';
import { MiniAudioPlayer } from './components/shell/MiniAudioPlayer';
import { StatusBar } from './components/shell/StatusBar';
import { SEARCH_KIND_TAB } from './components/shell/navConfig';
import { HybridSearchModal } from './components/HybridSearchModal';
import type {
  AudioProgress,
  DriveInfo,
  EngineStatus,
  LibraryData,
  MusicController,
  NowPlayingMeta,
  NowPlayingState,
  PendingTranscodeItem,
  StudioSection,
} from './types';

export type { StudioSection };

// Code-split heavy studios via React.lazy for instant cold start & clean Vite chunks
const TactileCinemaRail = lazy(() =>
  import('./components/TactileCinemaRail').then((m) => ({ default: m.TactileCinemaRail }))
);
const PhotobookWorkbench = lazy(() =>
  import('./components/PhotobookWorkbench').then((m) => ({ default: m.PhotobookWorkbench }))
);
const BioCLIPBirdStudio = lazy(() =>
  import('./components/BioCLIPBirdStudio').then((m) => ({ default: m.BioCLIPBirdStudio }))
);
const DriveManager = lazy(() =>
  import('./components/DriveManager').then((m) => ({ default: m.DriveManager }))
);
const LocalMusicStudio = lazy(() =>
  import('./components/LocalMusicStudio').then((m) => ({ default: m.LocalMusicStudio }))
);
const SubtitleDialogueStudio = lazy(() =>
  import('./components/SubtitleDialogueStudio').then((m) => ({ default: m.SubtitleDialogueStudio }))
);
const CinematicKnowledgeGraph = lazy(() =>
  import('./components/CinematicKnowledgeGraph').then((m) => ({ default: m.CinematicKnowledgeGraph }))
);
const TravelFootprintMap = lazy(() =>
  import('./components/TravelFootprintMap').then((m) => ({ default: m.TravelFootprintMap }))
);
const MediaTranscoder = lazy(() =>
  import('./components/MediaTranscoder').then((m) => ({ default: m.MediaTranscoder }))
);
const ImmichCloudManager = lazy(() =>
  import('./components/ImmichCloudManager').then((m) => ({ default: m.ImmichCloudManager }))
);
const AnimeSeriesRail = lazy(() =>
  import('./components/AnimeSeriesRail').then((m) => ({ default: m.AnimeSeriesRail }))
);

const INITIAL_LIBRARY: LibraryData = {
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
};

function isSameNowPlayingMeta(a: NowPlayingMeta | null, b: NowPlayingMeta | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.trackTitle === b.trackTitle &&
    a.artist === b.artist &&
    a.albumTitle === b.albumTitle &&
    a.cover === b.cover &&
    a.format === b.format &&
    a.isPlaying === b.isPlaying
  );
}

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<StudioSection>('cinema');
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(true);
  const [isSearchOpen, setIsSearchOpen] = useState<boolean>(false);
  const [libraryData, setLibraryData] = useState<LibraryData>(INITIAL_LIBRARY);
  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [engineStatus, setEngineStatus] = useState<EngineStatus>({ status: 'CONNECTING' });
  const [libraryVersion, setLibraryVersion] = useState<number>(0);

  // Cross-studio deep-link states & Persistent Hi-Res Music Mini-Player
  const [pendingBirdAssetId, setPendingBirdAssetId] = useState<string | null>(null);
  const [pendingTranscodeItem, setPendingTranscodeItem] = useState<PendingTranscodeItem | null>(null);
  const [musicMounted, setMusicMounted] = useState(false);

  // Decoupled audio state: metadata changes rarely (track/play toggle); progress ticks flow via pub-sub
  const [nowPlayingMeta, setNowPlayingMeta] = useState<NowPlayingMeta | null>(null);
  const nowPlayingMetaRef = useRef<NowPlayingMeta | null>(null);
  const audioProgressRef = useRef<AudioProgress>({ position: 0, length: 0 });
  const progressListenersRef = useRef<Set<(p: AudioProgress) => void>>(new Set());
  const musicCtrlRef = useRef<MusicController | null>(null);

  useEffect(() => {
    if (activeTab === 'music' && !musicMounted) setMusicMounted(true);
  }, [activeTab, musicMounted]);

  const subscribeAudioProgress = useCallback((listener: (p: AudioProgress) => void) => {
    progressListenersRef.current.add(listener);
    listener(audioProgressRef.current);
    return () => {
      progressListenersRef.current.delete(listener);
    };
  }, []);

  /**
   * Backward-compatible handler for LocalMusicStudio `onNowPlayingChange`.
   * High-frequency `position` ticks notify only MiniAudioPlayer subscribers and NEVER
   * trigger an App.tsx React re-render.
   */
  const handleNowPlayingChange = useCallback((state: NowPlayingState | null) => {
    if (!state) {
      audioProgressRef.current = { position: 0, length: 0 };
      progressListenersRef.current.forEach((fn) => fn(audioProgressRef.current));
      if (nowPlayingMetaRef.current !== null) {
        nowPlayingMetaRef.current = null;
        setNowPlayingMeta(null);
      }
      return;
    }

    const nextProgress: AudioProgress = { position: state.position, length: state.length };
    audioProgressRef.current = nextProgress;
    progressListenersRef.current.forEach((fn) => fn(nextProgress));

    const nextMeta: NowPlayingMeta = {
      trackTitle: state.trackTitle,
      artist: state.artist,
      albumTitle: state.albumTitle,
      cover: state.cover,
      format: state.format,
      isPlaying: state.isPlaying,
    };
    if (!isSameNowPlayingMeta(nowPlayingMetaRef.current, nextMeta)) {
      nowPlayingMetaRef.current = nextMeta;
      setNowPlayingMeta(nextMeta);
    }
  }, []);

  const fetchSnapshot = useCallback((signal?: AbortSignal, bumpVersion = true) => {
    apiGet<LibraryData>('/api/library', signal)
      .then((data) => {
        if (!signal?.aborted) setLibraryData(data);
      })
      .catch((err) => {
        if (!isAbortError(err)) {
          /* ignore transient offline state */
        }
      });

    apiGet<DriveInfo[]>('/api/drives', signal)
      .then((data) => {
        if (!signal?.aborted) setDrives(Array.isArray(data) ? data : []);
      })
      .catch((err) => {
        if (!isAbortError(err) && !signal?.aborted) setDrives([]);
      });

    apiGet<EngineStatus>('/api/status', signal)
      .then((data) => {
        if (!signal?.aborted) setEngineStatus(data);
      })
      .catch((err) => {
        if (!isAbortError(err) && !signal?.aborted) {
          setEngineStatus({ status: 'OFFLINE' });
        }
      });

    if (bumpVersion) {
      setLibraryVersion((v) => v + 1);
    }
  }, []);

  const reloadLibrary = useCallback(() => {
    fetchSnapshot(undefined, true);
  }, [fetchSnapshot]);

  // StrictMode-safe startup bootstrap: single probe + retry every 3s ONLY while backend is booting
  useEffect(() => {
    const controller = new AbortController();
    let retryTimer: number | null = null;
    let bootSettled = false;

    const checkBoot = async (initial: boolean) => {
      try {
        const status = await apiGet<EngineStatus>('/api/status', controller.signal);
        if (controller.signal.aborted) return;
        setEngineStatus(status);
        if (!bootSettled) {
          bootSettled = true;
          if (retryTimer !== null) {
            window.clearInterval(retryTimer);
            retryTimer = null;
          }
          fetchSnapshot(controller.signal, !initial);
        }
      } catch (err) {
        if (isAbortError(err) || controller.signal.aborted) return;
        setEngineStatus({ status: 'OFFLINE' });
        if (retryTimer === null) {
          retryTimer = window.setInterval(() => {
            void checkBoot(false);
          }, 3000);
        }
      }
    };

    void checkBoot(true);

    return () => {
      controller.abort();
      if (retryTimer !== null) window.clearInterval(retryTimer);
    };
  }, [fetchSnapshot]);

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

  const clearPendingBirdAsset = useCallback(() => {
    setPendingBirdAssetId(null);
  }, []);

  const jumpToTranscoder = useCallback((item: PendingTranscodeItem) => {
    setPendingTranscodeItem(item);
    setActiveTab('transcoder');
  }, []);

  const clearPendingTranscode = useCallback(() => {
    setPendingTranscodeItem(null);
  }, []);

  const handleSearchNavigate = useCallback(
    (kind: string, assetId?: string) => {
      if (kind === 'bird' && assetId) {
        jumpToBirdStudio(assetId);
        return;
      }
      if (SEARCH_KIND_TAB[kind]) {
        setActiveTab(SEARCH_KIND_TAB[kind]);
      }
    },
    [jumpToBirdStudio]
  );

  return (
    <ToastProvider>
      <FacetsProvider libraryVersion={libraryVersion}>
        <div className="flex flex-col h-screen w-screen bg-canvas text-ink-primary overflow-hidden">
          <AppHeader
            activeTab={activeTab}
            isSidebarOpen={isSidebarOpen}
            onToggleSidebar={() => setIsSidebarOpen((v) => !v)}
            onOpenSearch={() => setIsSearchOpen(true)}
            onNavigateDrives={() => setActiveTab('drives')}
            engineStatus={engineStatus}
          />

          <div className="flex-1 flex min-h-0 overflow-hidden">
            {isSidebarOpen && (
              <SidebarNav
                activeTab={activeTab}
                onSelectTab={setActiveTab}
                libraryData={libraryData}
                engineStatus={engineStatus}
              />
            )}

            <main className="flex-1 min-w-0 overflow-y-auto px-6 py-5 bg-canvas">
              <div className="w-full mx-auto">
                <Suspense
                  fallback={
                    <div className="py-24 flex items-center justify-center gap-2 text-xs text-ink-muted">
                      <Loader2 className="w-4 h-4 animate-spin text-accent" aria-hidden="true" />
                      <span>正在载入工坊模块...</span>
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
                      onClearInitialAsset={clearPendingBirdAsset}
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
                        onNowPlayingChange={handleNowPlayingChange}
                        controllerRef={musicCtrlRef}
                      />
                    </div>
                  )}
                  {activeTab === 'transcoder' && (
                    <MediaTranscoder
                      presets={libraryData.transcodePresets}
                      pendingItem={pendingTranscodeItem}
                      onClearPending={clearPendingTranscode}
                    />
                  )}
                  {activeTab === 'cloud' && <ImmichCloudManager onLibraryChanged={reloadLibrary} />}
                  {activeTab === 'drives' && (
                    <DriveManager
                      drives={drives}
                      catalogDir={engineStatus.catalogDir || ''}
                      onLibraryChanged={reloadLibrary}
                    />
                  )}
                </Suspense>
              </div>
            </main>
          </div>

          {nowPlayingMeta && activeTab !== 'music' && (
            <MiniAudioPlayer
              meta={nowPlayingMeta}
              initialProgress={audioProgressRef.current}
              subscribeProgress={subscribeAudioProgress}
              controllerRef={musicCtrlRef}
              onOpenMusicStudio={() => setActiveTab('music')}
            />
          )}

          <StatusBar engineStatus={engineStatus} />

          <HybridSearchModal
            isOpen={isSearchOpen}
            onClose={() => setIsSearchOpen(false)}
            onNavigate={handleSearchNavigate}
          />
        </div>
      </FacetsProvider>
    </ToastProvider>
  );
};

export default App;
