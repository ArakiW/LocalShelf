import React from 'react';
import { ChevronRight, FolderPlus, PanelLeft, Search } from 'lucide-react';
import type { EngineStatus, StudioSection } from '../../types';
import { getNavItem } from './navConfig';

export interface AppHeaderProps {
  activeTab: StudioSection;
  isSidebarOpen: boolean;
  onToggleSidebar: () => void;
  onOpenSearch: () => void;
  onNavigateDrives: () => void;
  engineStatus: EngineStatus;
}

export const AppHeader: React.FC<AppHeaderProps> = ({
  activeTab,
  isSidebarOpen,
  onToggleSidebar,
  onOpenSearch,
  onNavigateDrives,
  engineStatus,
}) => {
  const current = getNavItem(activeTab);
  const online = engineStatus.status === 'ONLINE';
  const connecting = engineStatus.status === 'CONNECTING';
  const hasRoots = typeof engineStatus.roots === 'number' && engineStatus.roots > 0;

  return (
    <header className="h-12 border-b border-border-subtle bg-shell px-4 flex items-center justify-between gap-4 shrink-0 z-20 select-none">
      {/* Left: Sidebar Toggle + Monogram + Active Studio Breadcrumb */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-expanded={isSidebarOpen}
          aria-label={isSidebarOpen ? '收起侧边导航' : '展开侧边导航'}
          title={isSidebarOpen ? '收起侧边导航' : '展开侧边导航'}
          className="w-8 h-8 rounded-lg bg-surface hover:bg-elevated text-ink-muted hover:text-ink-primary border border-border-subtle flex items-center justify-center transition-colors duration-150 ease-studio shrink-0"
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <div className="w-6 h-6 rounded-md bg-accent-tint border border-accent-border text-accent flex items-center justify-center font-mono font-bold text-[11px] tracking-tight">
            LS
          </div>
          <span className="font-semibold text-sm tracking-tight text-ink-primary">
            LocalShelf
          </span>
        </div>

        <nav
          aria-label="当前工坊位置"
          className="hidden md:flex items-center gap-1.5 text-xs text-ink-muted pl-2 border-l border-border-subtle min-w-0"
        >
          <span className="truncate">{current.groupLabel}</span>
          <ChevronRight className="w-3.5 h-3.5 text-ink-subtle shrink-0" aria-hidden="true" />
          <span className="text-ink-primary font-medium truncate">{current.label}</span>
        </nav>
      </div>

      {/* Center: Spotlight Global Search Trigger */}
      <div className="flex-1 max-w-md flex justify-center">
        <button
          type="button"
          onClick={onOpenSearch}
          className="w-full h-8 px-3 rounded-lg bg-inset hover:bg-surface border border-border-default hover:border-border-strong text-xs text-ink-muted hover:text-ink-primary flex items-center justify-between gap-2 transition-colors duration-150 ease-studio"
        >
          <span className="flex items-center gap-2 min-w-0">
            <Search className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" />
            <span className="truncate">全局搜索电影、台词、照片、鸟种...</span>
          </span>
          <kbd className="px-1.5 py-0.5 rounded bg-elevated text-[11px] font-mono text-ink-muted border border-border-subtle shrink-0 leading-none">
            Ctrl+K
          </kbd>
        </button>
      </div>

      {/* Right: Quiet Engine Status + First-Run Mount Shortcut */}
      <div className="flex items-center gap-2.5 shrink-0">
        {online && !hasRoots && activeTab !== 'drives' && (
          <button
            type="button"
            onClick={onNavigateDrives}
            className="hidden lg:inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg bg-accent-tint hover:bg-accent/20 text-accent border border-accent-border text-[11px] font-semibold transition-colors"
          >
            <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
            挂载本地目录
          </button>
        )}

        <div
          className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border text-[11px] font-medium ${
            online
              ? 'bg-bio-tint border-bio-border text-bio'
              : connecting
                ? 'bg-warning-tint border-warning-border text-warning'
                : 'bg-danger-tint border-danger-border text-danger'
          }`}
          title={`本地引擎状态: ${engineStatus.status}`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              online ? 'bg-bio' : connecting ? 'bg-warning animate-pulse' : 'bg-danger'
            }`}
            aria-hidden="true"
          />
          <span className="hidden sm:inline">
            {online ? '本地引擎在线' : connecting ? '连接引擎中' : '引擎离线'}
          </span>
        </div>
      </div>
    </header>
  );
};
