import React, { useEffect, useId } from 'react';
import { X } from 'lucide-react';

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl' | '2xl' | 'full';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  headerActions?: React.ReactNode;
  footer?: React.ReactNode;
  size?: ModalSize;
  /** Override z-index class (e.g. `z-[1000]` when rendered above Leaflet map controls). */
  zClass?: string;
  /** Render bare shell without default header/padding (e.g. Command Palette). */
  bare?: boolean;
  /** Position near top of viewport (command palette style) instead of vertical center. */
  alignTop?: boolean;
  /** Disable Escape key close while an irreversible action is running. */
  disableEscape?: boolean;
  ariaLabel?: string;
  bodyClassName?: string;
  children: React.ReactNode;
}

const SIZE_CLASSES: Record<ModalSize, string> = {
  sm: 'max-w-md',
  md: 'max-w-xl',
  lg: 'max-w-3xl',
  xl: 'max-w-5xl',
  '2xl': 'max-w-6xl',
  full: 'max-w-[94vw]',
};

export const Modal: React.FC<ModalProps> = ({
  open,
  onClose,
  title,
  subtitle,
  icon,
  headerActions,
  footer,
  size = 'xl',
  zClass = 'z-50',
  bare = false,
  alignTop = false,
  disableEscape = false,
  ariaLabel,
  bodyClassName = 'p-5 overflow-y-auto',
  children,
}) => {
  const titleId = useId();

  useEffect(() => {
    if (!open || disableEscape) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, disableEscape, onClose]);

  if (!open) return null;

  return (
    <div
      className={`fixed inset-0 ${zClass} flex ${
        alignTop ? 'items-start pt-16 sm:pt-20' : 'items-center'
      } justify-center bg-black/80 backdrop-blur-sm p-4`}
      onClick={() => {
        if (!disableEscape) onClose();
      }}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-label={!title ? ariaLabel : undefined}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full ${SIZE_CLASSES[size]} bg-surface border border-border-default rounded-xl shadow-overlay overflow-hidden flex flex-col max-h-[92vh]`}
      >
        {!bare && (
          <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-border-subtle bg-shell shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              {icon && <span className="shrink-0 flex items-center text-accent">{icon}</span>}
              <div className="min-w-0">
                {title && (
                  <h2 id={titleId} className="text-sm font-semibold text-ink-primary truncate">
                    {title}
                  </h2>
                )}
                {subtitle && (
                  <div className="text-[11px] text-ink-muted truncate mt-0.5">{subtitle}</div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {headerActions}
              <button
                type="button"
                onClick={onClose}
                disabled={disableEscape}
                aria-label="关闭窗口"
                title="关闭 (Esc)"
                className="w-8 h-8 rounded-lg bg-elevated hover:bg-elevated/80 border border-border-subtle text-ink-muted hover:text-ink-primary flex items-center justify-center transition-colors disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        <div className={bare ? 'flex flex-col min-h-0 flex-1' : `flex-1 min-h-0 ${bodyClassName}`}>
          {children}
        </div>

        {!bare && footer && (
          <div className="px-5 py-3 border-t border-border-subtle bg-shell flex items-center justify-end gap-2 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};
