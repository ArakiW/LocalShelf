import React from 'react';

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  compact?: boolean;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  action,
  compact = false,
  className = '',
}) => {
  return (
    <div
      className={`rounded-xl border border-dashed border-border-default bg-surface/60 text-center flex flex-col items-center justify-center ${
        compact ? 'py-8 px-4 gap-2' : 'py-14 px-6 gap-2.5'
      } ${className}`}
    >
      {icon && (
        <div
          className="w-10 h-10 rounded-xl bg-elevated border border-border-subtle flex items-center justify-center text-ink-muted"
          aria-hidden="true"
        >
          {icon}
        </div>
      )}
      <div className="text-sm font-semibold text-ink-primary">{title}</div>
      {description && (
        <p className="text-xs text-ink-muted max-w-md leading-5">{description}</p>
      )}
      {action && <div className="pt-1.5">{action}</div>}
    </div>
  );
};

export interface CardGridSkeletonProps {
  count?: number;
  aspect?: 'poster' | 'photo' | 'card';
  className?: string;
}

export const CardGridSkeleton: React.FC<CardGridSkeletonProps> = ({
  count = 12,
  aspect = 'photo',
  className = '',
}) => {
  const gridCls =
    aspect === 'card'
      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
      : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7';

  const mediaCls =
    aspect === 'poster'
      ? 'aspect-[2/3]'
      : aspect === 'photo'
        ? 'aspect-[4/3]'
        : 'h-20';

  return (
    <div
      aria-busy="true"
      aria-label="正在加载内容"
      className={`grid ${gridCls} gap-4 ${className}`}
    >
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="rounded-xl bg-surface border border-border-subtle overflow-hidden animate-pulse"
        >
          <div className={`${mediaCls} bg-elevated/70`} />
          {aspect !== 'poster' && (
            <div className="p-3 space-y-2">
              <div className="h-3 w-3/4 rounded bg-elevated" />
              <div className="h-2.5 w-1/2 rounded bg-elevated/70" />
            </div>
          )}
        </div>
      ))}
    </div>
  );
};
