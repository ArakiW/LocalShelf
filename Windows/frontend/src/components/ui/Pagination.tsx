import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from './Button';

export interface PaginationProps {
  page: number;
  totalPages: number;
  total?: number;
  pageSize?: number;
  unitLabel?: string;
  onPageChange: (nextPage: number) => void;
  /** Compact inline layout (e.g. section headers or Bird photo filmstrip). */
  compact?: boolean;
  className?: string;
}

export const Pagination: React.FC<PaginationProps> = ({
  page,
  totalPages,
  total,
  pageSize,
  unitLabel = '项',
  onPageChange,
  compact = false,
  className = '',
}) => {
  if (totalPages <= 1) return null;

  const canPrev = page > 1;
  const canNext = page < totalPages;

  if (compact) {
    return (
      <div className={`flex items-center gap-2 text-xs text-ink-muted tabular-nums select-none ${className}`}>
        <span>
          第 <span className="text-ink-primary font-mono">{page}</span> / {totalPages} 页
          {total !== undefined ? ` · 共 ${total.toLocaleString()} ${unitLabel}` : ''}
        </span>
        <div className="flex items-center gap-1">
          <Button
            variant="secondary"
            size="xs"
            iconOnly
            aria-label="上一页"
            title="上一页"
            disabled={!canPrev}
            onClick={() => onPageChange(Math.max(1, page - 1))}
            leftIcon={<ChevronLeft className="w-3.5 h-3.5" />}
          />
          <Button
            variant="secondary"
            size="xs"
            iconOnly
            aria-label="下一页"
            title="下一页"
            disabled={!canNext}
            onClick={() => onPageChange(Math.min(totalPages, page + 1))}
            leftIcon={<ChevronRight className="w-3.5 h-3.5" />}
          />
        </div>
      </div>
    );
  }

  const start = total && pageSize ? (page - 1) * pageSize + 1 : null;
  const end = total && pageSize ? Math.min(page * pageSize, total) : null;

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border-subtle text-xs text-ink-muted tabular-nums select-none ${className}`}
    >
      <span>
        {start !== null && end !== null && total !== undefined
          ? `显示第 ${start.toLocaleString()}–${end.toLocaleString()} ${unitLabel} · 共 ${total.toLocaleString()} ${unitLabel} (第 ${page} / ${totalPages} 页)`
          : `第 ${page} / ${totalPages} 页${total !== undefined ? ` · 共 ${total.toLocaleString()} ${unitLabel}` : ''}`}
      </span>
      <div className="flex items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={!canPrev}
          onClick={() => onPageChange(Math.max(1, page - 1))}
          leftIcon={<ChevronLeft className="w-4 h-4" />}
        >
          上一页
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={!canNext}
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
          rightIcon={<ChevronRight className="w-4 h-4" />}
        >
          下一页
        </Button>
      </div>
    </div>
  );
};
