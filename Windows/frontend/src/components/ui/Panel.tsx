import React from 'react';

export type PanelVariant = 'surface' | 'inset' | 'elevated' | 'accent' | 'bio' | 'warning' | 'danger';
export type PanelPadding = 'none' | 'sm' | 'md' | 'lg';

export interface PanelProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  variant?: PanelVariant;
  padding?: PanelPadding;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  headerRight?: React.ReactNode;
}

const VARIANT_CLASSES: Record<PanelVariant, string> = {
  surface: 'bg-surface border-border-subtle',
  inset: 'bg-inset border-border-subtle',
  elevated: 'bg-elevated border-border-default',
  accent: 'bg-accent-tint border-accent-border',
  bio: 'bg-bio-tint border-bio-border',
  warning: 'bg-warning-tint border-warning-border',
  danger: 'bg-danger-tint border-danger-border',
};

const PADDING_CLASSES: Record<PanelPadding, string> = {
  none: '',
  sm: 'p-3',
  md: 'p-4',
  lg: 'p-5',
};

export const Panel: React.FC<PanelProps> = ({
  variant = 'surface',
  padding = 'md',
  title,
  subtitle,
  icon,
  headerRight,
  className = '',
  children,
  ...rest
}) => {
  const hasHeader = Boolean(title || headerRight || icon);

  return (
    <div
      className={`rounded-xl border ${VARIANT_CLASSES[variant]} ${PADDING_CLASSES[padding]} ${className}`}
      {...rest}
    >
      {hasHeader && (
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-border-subtle">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
              {icon && <span className="shrink-0 flex items-center">{icon}</span>}
              <span className="truncate">{title}</span>
            </div>
            {subtitle && (
              <p className="text-xs text-ink-muted mt-0.5 leading-5">{subtitle}</p>
            )}
          </div>
          {headerRight && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">{headerRight}</div>
          )}
        </div>
      )}
      {children}
    </div>
  );
};
