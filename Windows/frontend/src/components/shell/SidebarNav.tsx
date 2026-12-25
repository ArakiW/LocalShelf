import React from 'react';
import type { EngineStatus, LibraryData, StudioSection } from '../../types';
import { NAV_GROUPS } from './navConfig';

export interface SidebarNavProps {
  activeTab: StudioSection;
  onSelectTab: (tab: StudioSection) => void;
  libraryData: LibraryData;
  engineStatus: EngineStatus;
}

export const SidebarNav: React.FC<SidebarNavProps> = ({
  activeTab,
  onSelectTab,
  libraryData,
  engineStatus,
}) => {
  const sampleSet = new Set<string>(libraryData.sampleCategories || []);
  const birdSpeciesCount = engineStatus.birdSummary?.uniqueSpecies ?? 0;

  const formatCount = (key: string, value?: number): string => {
    if (sampleSet.has(key)) return '示例';
    return (value ?? 0).toLocaleString();
  };

  const getBadgeText = (id: StudioSection): string => {
    switch (id) {
      case 'cinema':
        return formatCount('films', libraryData.counts?.films);
      case 'anime':
        return formatCount('anime', libraryData.counts?.series);
      case 'quotes':
        return formatCount('quotes', libraryData.counts?.quotes);
      case 'graph':
        return '拓扑';
      case 'photos':
        return formatCount('photos', libraryData.counts?.photos);
      case 'birds':
        return birdSpeciesCount > 0
          ? `${birdSpeciesCount}/325`
          : `${engineStatus.candidateVocabularySize || 325}种`;
      case 'travel':
        return formatCount('travelPins', libraryData.travelPins?.length);
      case 'music':
        return formatCount('music', libraryData.counts?.albums);
      case 'transcoder':
        return (engineStatus.gpuTranscodeBackend || 'GPU')
          .replace('NVIDIA ', '')
          .replace('Intel ', '')
          .replace('AMD ', '');
      case 'cloud':
        return 'NAS';
      case 'drives': {
        const rootsCount = typeof engineStatus.roots === 'number' ? engineStatus.roots : 0;
        return `${rootsCount} 目录`;
      }
      default:
        return '';
    }
  };

  return (
    <aside
      aria-label="工坊主导航"
      className="w-60 border-r border-border-subtle bg-shell px-3 py-4 flex flex-col shrink-0 overflow-y-auto select-none"
    >
      <nav className="space-y-5">
        {NAV_GROUPS.map((group) => (
          <div key={group.id} className="space-y-1">
            <div className="text-[11px] font-semibold text-ink-muted px-2.5 pb-1 tracking-wide">
              {group.label}
            </div>
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              const badgeText = getBadgeText(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => onSelectTab(item.id)}
                  className={`w-full h-9 px-2.5 rounded-lg text-xs flex items-center justify-between gap-2 border transition-colors duration-150 ease-studio ${
                    isActive
                      ? 'bg-accent-tint text-ink-primary border-accent-border font-semibold'
                      : 'bg-transparent border-transparent text-ink-secondary hover:bg-elevated/70 hover:text-ink-primary font-medium'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-accent' : 'text-ink-muted'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{item.label}</span>
                  </span>

                  {badgeText && (
                    <span
                      className={`text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-md border shrink-0 leading-none ${
                        isActive
                          ? 'bg-accent/15 text-accent border-accent-border'
                          : 'bg-inset text-ink-muted border-border-subtle'
                      }`}
                    >
                      {badgeText}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
    </aside>
  );
};
