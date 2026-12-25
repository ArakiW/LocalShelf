import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, AlertTriangle, X } from 'lucide-react';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastOptions {
  actionLabel?: string;
  onAction?: () => void;
  /** Defaults to 3500ms (5500ms for errors or actionable toasts). Set 0 to persist until dismissed. */
  durationMs?: number;
}

interface ToastEntry {
  id: number;
  tone: ToastTone;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

export interface ToastApi {
  show: (tone: ToastTone, message: string, opts?: ToastOptions) => number;
  info: (message: string, opts?: ToastOptions) => number;
  success: (message: string, opts?: ToastOptions) => number;
  warning: (message: string, opts?: ToastOptions) => number;
  error: (message: string, opts?: ToastOptions) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const TONE_STYLE: Record<ToastTone, { box: string; icon: React.ReactNode }> = {
  info: {
    box: 'bg-elevated border-accent-border text-ink-primary',
    icon: <Info className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />,
  },
  success: {
    box: 'bg-elevated border-bio-border text-ink-primary',
    icon: <CheckCircle2 className="w-4 h-4 text-bio shrink-0" aria-hidden="true" />,
  },
  warning: {
    box: 'bg-elevated border-warning-border text-ink-primary',
    icon: <AlertTriangle className="w-4 h-4 text-warning shrink-0" aria-hidden="true" />,
  },
  error: {
    box: 'bg-elevated border-danger-border text-ink-primary',
    icon: <AlertCircle className="w-4 h-4 text-danger shrink-0" aria-hidden="true" />,
  },
};

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<ToastEntry[]>([]);
  const nextIdRef = useRef(1);
  const timersRef = useRef<Map<number, number>>(new Map());

  const dismiss = useCallback((id: number) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const show = useCallback(
    (tone: ToastTone, message: string, opts?: ToastOptions): number => {
      const id = nextIdRef.current++;
      setItems((prev) => [...prev.slice(-3), { id, tone, message, actionLabel: opts?.actionLabel, onAction: opts?.onAction }]);

      const duration =
        opts?.durationMs !== undefined
          ? opts.durationMs
          : tone === 'error' || opts?.actionLabel
            ? 5500
            : 3200;

      if (duration > 0) {
        const timer = window.setTimeout(() => {
          timersRef.current.delete(id);
          setItems((prev) => prev.filter((item) => item.id !== id));
        }, duration);
        timersRef.current.set(id, timer);
      }

      return id;
    },
    []
  );

  useEffect(() => {
    return () => {
      timersRef.current.forEach((timer) => window.clearTimeout(timer));
      timersRef.current.clear();
    };
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      show,
      info: (msg, opts) => show('info', msg, opts),
      success: (msg, opts) => show('success', msg, opts),
      warning: (msg, opts) => show('warning', msg, opts),
      error: (msg, opts) => show('error', msg, opts),
      dismiss,
    }),
    [show, dismiss]
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      {items.length > 0 && (
        <div
          aria-live="polite"
          aria-atomic="false"
          className="fixed bottom-10 right-5 z-[1100] flex flex-col gap-2 max-w-md w-[calc(100vw-2.5rem)] sm:w-auto pointer-events-none"
        >
          {items.map((item) => {
            const style = TONE_STYLE[item.tone];
            return (
              <div
                key={item.id}
                role={item.tone === 'error' ? 'alert' : 'status'}
                className={`pointer-events-auto flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border shadow-popover text-xs ${style.box}`}
              >
                {style.icon}
                <span className="flex-1 min-w-0 leading-5 break-words">{item.message}</span>
                {item.actionLabel && item.onAction && (
                  <button
                    type="button"
                    onClick={() => {
                      item.onAction?.();
                      dismiss(item.id);
                    }}
                    className="px-2 py-1 rounded-lg bg-accent text-accent-ink font-semibold text-[11px] shrink-0 hover:bg-accent-hover transition-colors"
                  >
                    {item.actionLabel}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => dismiss(item.id)}
                  aria-label="关闭通知"
                  className="p-1 rounded-md text-ink-muted hover:text-ink-primary shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </ToastContext.Provider>
  );
};

const NOOP_TOAST: ToastApi = {
  show: () => 0,
  info: () => 0,
  success: () => 0,
  warning: () => 0,
  error: () => 0,
  dismiss: () => {},
};

export function useToast(): ToastApi {
  return useContext(ToastContext) ?? NOOP_TOAST;
}
