import React from 'react';

export interface FilterPillProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active: boolean;
  icon?: React.ReactNode;
  count?: number | string;
  /** Restrained accent by default; `bio` for wildlife/verified; `danger` strictly for favorites. */
  tone?: 'accent' | 'bio' | 'danger';
}

const ACTIVE_PILL: Record<'accent' | 'bio' | 'danger', string> = {
  accent: 'bg-accent-tint text-accent border-accent-border font-semibold',
  bio: 'bg-bio-tint text-bio border-bio-border font-semibold',
  danger: 'bg-danger-tint text-danger border-danger-border font-semibold',
};

export const FilterPill: React.FC<FilterPillProps> = ({
  active,
  icon,
  count,
  tone = 'accent',
  className = '',
  children,
  ...rest
}) => {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border text-[11px] select-none whitespace-nowrap transition-colors duration-150 ease-studio ${
        active
          ? ACTIVE_PILL[tone]
          : 'bg-inset border-border-subtle text-ink-muted hover:text-ink-primary hover:border-border-default font-medium'
      } ${className}`}
      {...rest}
    >
      {icon && <span className="shrink-0 flex items-center">{icon}</span>}
      <span>{children}</span>
      {count !== undefined && (
        <span className="font-mono tabular-nums opacity-80">({count})</span>
      )}
    </button>
  );
};

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
  count?: number | string;
  /** Optional small status pulse indicator (e.g. active batch scan). */
  dot?: boolean;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  size?: 'xs' | 'sm';
  tone?: 'accent' | 'bio';
  className?: string;
  ariaLabel?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'sm',
  tone = 'accent',
  className = '',
  ariaLabel,
}: SegmentedControlProps<T>) {
  const activeCls =
    tone === 'bio'
      ? 'bg-bio text-bio-ink font-semibold'
      : 'bg-accent text-accent-ink font-semibold';

  const padCls = size === 'xs' ? 'h-6 px-2 text-[11px]' : 'h-7 px-2.5 text-xs';

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`inline-flex items-center bg-inset border border-border-subtle rounded-lg p-0.5 gap-0.5 select-none ${className}`}
    >
      {options.map((opt) => {
        const isActive = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={isActive}
            onClick={() => onChange(opt.value)}
            className={`inline-flex items-center gap-1.5 rounded-md whitespace-nowrap transition-colors duration-150 ease-studio ${padCls} ${
              isActive
                ? activeCls
                : 'text-ink-muted hover:text-ink-primary font-medium'
            }`}
          >
            {opt.icon && <span className="shrink-0 flex items-center">{opt.icon}</span>}
            <span>{opt.label}</span>
            {opt.count !== undefined && (
              <span className="font-mono tabular-nums opacity-80">({opt.count})</span>
            )}
            {opt.dot && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-warning animate-pulse shrink-0"
                aria-hidden="true"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
