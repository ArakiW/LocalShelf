import React from 'react';

export interface StudioHeaderProps {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  subtitleEn?: string;
  description?: React.ReactNode;
  badge?: React.ReactNode;
  actions?: React.ReactNode;
  /** Default `accent` across all studios; `bio` reserved for BioCLIP wildlife AI. */
  iconTone?: 'accent' | 'bio';
}

export const StudioHeader: React.FC<StudioHeaderProps> = ({
  icon: Icon,
  title,
  subtitleEn,
  description,
  badge,
  actions,
  iconTone = 'accent',
}) => {
  const iconToneCls =
    iconTone === 'bio'
      ? 'bg-bio-tint text-bio border-bio-border'
      : 'bg-accent-tint text-accent border-accent-border';

  return (
    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3.5 border-b border-border-subtle">
      <div className="min-w-0">
        <div className="flex items-center gap-2.5 flex-wrap">
          <span
            className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${iconToneCls}`}
            aria-hidden="true"
          >
            <Icon className="w-4 h-4" />
          </span>
          <h1 className="text-lg font-semibold tracking-tight text-ink-primary leading-tight">
            {title}
          </h1>
          {subtitleEn && (
            <span className="text-xs font-medium text-ink-muted hidden sm:inline">
              · {subtitleEn}
            </span>
          )}
          {badge}
        </div>
        {description && (
          <p className="text-xs text-ink-muted mt-1.5 leading-5">{description}</p>
        )}
      </div>

      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
      )}
    </div>
  );
};
