import React from 'react';
import { Shield } from 'lucide-react';

export type BadgeTone = 'neutral' | 'accent' | 'bio' | 'warning' | 'danger';
export type BadgeSize = 'xs' | 'sm';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  solid?: boolean;
  size?: BadgeSize;
  mono?: boolean;
  icon?: React.ReactNode;
}

const SOFT_TONE: Record<BadgeTone, string> = {
  neutral: 'bg-elevated text-ink-secondary border-border-subtle',
  accent: 'bg-accent-tint text-accent border-accent-border',
  bio: 'bg-bio-tint text-bio border-bio-border',
  warning: 'bg-warning-tint text-warning border-warning-border',
  danger: 'bg-danger-tint text-danger border-danger-border',
};

const SOLID_TONE: Record<BadgeTone, string> = {
  neutral: 'bg-elevated text-ink-primary border-border-default',
  accent: 'bg-accent text-accent-ink border-transparent font-semibold',
  bio: 'bg-bio text-bio-ink border-transparent font-semibold',
  warning: 'bg-warning text-warning-ink border-transparent font-semibold',
  danger: 'bg-danger text-danger-ink border-transparent font-semibold',
};

const SIZE_CLASSES: Record<BadgeSize, string> = {
  xs: 'px-1.5 py-0.5 text-[11px] leading-none gap-1',
  sm: 'px-2 py-0.5 text-[11px] leading-4 gap-1',
};

export const Badge: React.FC<BadgeProps> = ({
  tone = 'neutral',
  solid = false,
  size = 'sm',
  mono = false,
  icon,
  className = '',
  children,
  ...rest
}) => {
  return (
    <span
      className={`inline-flex items-center rounded-full border font-medium whitespace-nowrap shrink-0 ${
        solid ? SOLID_TONE[tone] : SOFT_TONE[tone]
      } ${SIZE_CLASSES[size]} ${mono ? 'font-mono tabular-nums' : ''} ${className}`}
      {...rest}
    >
      {icon && <span className="shrink-0 flex items-center">{icon}</span>}
      {children}
    </span>
  );
};

export interface ProtectionBadgeProps {
  level?: string | null;
  labelZH?: string | null;
  compact?: boolean;
}

/** Shared national wildlife protection level badge (CN-I / CN-II) used in Bird Studio, Photobook & Map. */
export const ProtectionBadge: React.FC<ProtectionBadgeProps> = ({
  level,
  labelZH,
  compact = false,
}) => {
  if (level !== 'CN-I' && level !== 'CN-II') return null;

  const isFirstClass = level === 'CN-I';
  const text = compact
    ? isFirstClass
      ? '一级'
      : '二级'
    : labelZH || (isFirstClass ? '国家一级保护' : '国家二级保护');

  return (
    <Badge
      tone="warning"
      solid={isFirstClass}
      size="xs"
      icon={<Shield className="w-3 h-3" aria-hidden="true" />}
    >
      {text}
    </Badge>
  );
};
