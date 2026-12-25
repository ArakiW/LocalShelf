import React from 'react';
import { Loader2, Search, X } from 'lucide-react';

export interface ToolbarProps {
  primary: React.ReactNode;
  secondary?: React.ReactNode;
  className?: string;
}

export const Toolbar: React.FC<ToolbarProps> = ({ primary, secondary, className = '' }) => {
  return (
    <div className={`rounded-xl bg-surface border border-border-subtle p-3 space-y-2.5 ${className}`}>
      <div className="flex flex-wrap items-center gap-2 text-xs">{primary}</div>
      {secondary && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-border-subtle text-xs">
          {secondary}
        </div>
      )}
    </div>
  );
};

export interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  loading?: boolean;
  onClear?: () => void;
  className?: string;
  inputClassName?: string;
  autoFocus?: boolean;
  ariaLabel?: string;
}

export const SearchInput: React.FC<SearchInputProps> = ({
  value,
  onChange,
  placeholder = '搜索...',
  loading = false,
  onClear,
  className = '',
  inputClassName = '',
  autoFocus = false,
  ariaLabel,
}) => {
  const handleClear = () => {
    onChange('');
    onClear?.();
  };

  return (
    <div className={`relative flex items-center ${className}`}>
      {loading ? (
        <Loader2
          className="w-3.5 h-3.5 text-accent animate-spin absolute left-2.5 pointer-events-none"
          aria-hidden="true"
        />
      ) : (
        <Search
          className="w-3.5 h-3.5 text-ink-muted absolute left-2.5 pointer-events-none"
          aria-hidden="true"
        />
      )}
      <input
        type="text"
        value={value}
        autoFocus={autoFocus}
        aria-label={ariaLabel || placeholder}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`w-full h-8 pl-8 ${value ? 'pr-7' : 'pr-3'} rounded-lg bg-inset border border-border-default text-xs text-ink-primary placeholder:text-ink-muted transition-colors ${inputClassName}`}
      />
      {value && (
        <button
          type="button"
          onClick={handleClear}
          aria-label="清除搜索"
          className="absolute right-2 p-0.5 rounded text-ink-muted hover:text-ink-primary"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
};

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectFieldProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'onChange'> {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
}

export const SelectField: React.FC<SelectFieldProps> = ({
  value,
  onChange,
  options,
  placeholder,
  className = '',
  ...rest
}) => {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`h-8 px-2.5 rounded-lg bg-inset border border-border-default text-xs text-ink-primary transition-colors ${className}`}
      {...rest}
    >
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  );
};
