import React from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'bio' | 'secondary' | 'outline' | 'ghost' | 'danger';
export type ButtonSize = 'xs' | 'sm' | 'md';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  iconOnly?: boolean;
  active?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-accent hover:bg-accent-hover text-accent-ink border-transparent font-semibold',
  bio:
    'bg-bio hover:bg-bio-hover text-bio-ink border-transparent font-semibold',
  secondary:
    'bg-elevated hover:bg-elevated/80 text-ink-primary border-border-default hover:border-border-strong font-medium',
  outline:
    'bg-inset hover:bg-elevated text-ink-secondary hover:text-ink-primary border-border-default hover:border-border-strong font-medium',
  ghost:
    'bg-transparent hover:bg-elevated text-ink-muted hover:text-ink-primary border-transparent font-medium',
  danger:
    'bg-danger-tint hover:bg-danger/25 text-danger border-danger-border font-semibold',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: 'h-7 px-2 text-[11px] gap-1',
  sm: 'h-8 px-3 text-xs gap-1.5',
  md: 'h-9 px-3.5 text-xs gap-2',
};

const ICON_ONLY_SIZE: Record<ButtonSize, string> = {
  xs: 'h-7 w-7 p-0',
  sm: 'h-8 w-8 p-0',
  md: 'h-9 w-9 p-0',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'secondary',
      size = 'sm',
      loading = false,
      leftIcon,
      rightIcon,
      iconOnly = false,
      active = false,
      disabled,
      type = 'button',
      className = '',
      children,
      ...rest
    },
    ref
  ) => {
    const activeRing = active
      ? 'bg-accent-tint text-accent border-accent-border'
      : VARIANT_CLASSES[variant];

    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        className={`inline-flex items-center justify-center rounded-lg border select-none whitespace-nowrap transition-colors duration-150 ease-studio disabled:opacity-45 disabled:pointer-events-none ${activeRing} ${
          iconOnly ? ICON_ONLY_SIZE[size] : SIZE_CLASSES[size]
        } ${className}`}
        {...rest}
      >
        {loading ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
        ) : (
          leftIcon && <span className="shrink-0 flex items-center">{leftIcon}</span>
        )}
        {children}
        {!loading && rightIcon && (
          <span className="shrink-0 flex items-center">{rightIcon}</span>
        )}
      </button>
    );
  }
);

Button.displayName = 'Button';
