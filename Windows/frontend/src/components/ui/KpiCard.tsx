import React from 'react';

export type KpiTone = 'neutral' | 'accent' | 'bio' | 'warning' | 'danger';

export interface KpiCardProps {
  label: string;
  value: React.ReactNode;
  suffix?: React.ReactNode;
  icon?: React.ReactNode;
  tone?: KpiTone;
  compact?: boolean;
  className?: string;
}

const VALUE_TONE: Record<KpiTone, string> = {
  neutral: 'text-ink-primary',
  accent: 'text-accent',
  bio: 'text-bio',
  warning: 'text-warning',
  danger: 'text-danger',
};

const BORDER_TONE: Record<KpiTone, string> = {
  neutral: 'border-border-subtle',
  accent: 'border-accent-border',
  bio: 'border-bio-border',
  warning: 'border-warning-border',
  danger: 'border-danger-border',
};

export const KpiCard: React.FC<KpiCardProps> = ({
  label,
  value,
  suffix,
  icon,
  tone = 'neutral',
  compact = false,
  className = '',
}) => {
  return (
    <div
      className={`rounded-xl bg-surface border ${BORDER_TONE[tone]} ${
        compact ? 'p-3' : 'p-4'
      } ${className}`}
    >
      <div className="flex items-center justify-between gap-2 text-[11px] text-ink-muted font-medium">
        <span className="truncate">{label}</span>
        {icon && <span className="shrink-0 opacity-80">{icon}</span>}
      </div>
      <div
        className={`font-mono font-bold tabular-nums leading-tight mt-1 ${
          compact ? 'text-base' : 'text-xl'
        } ${VALUE_TONE[tone]}`}
      >
        {value}
        {suffix && (
          <span className="text-xs font-normal text-ink-muted ml-1">{suffix}</span>
        )}
      </div>
    </div>
  );
};
