/** @type {import('tailwindcss').Config} */
const rgb = (varName) => `rgb(var(${varName}) / <alpha-value>)`;

module.exports = {
  content: [
    "./frontend/index.html",
    "./frontend/src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Obsidian Darkroom & Archival Field Studio semantic tokens (RGB channel alpha-aware)
        background: rgb('--ls-bg-canvas-rgb'),
        canvas: rgb('--ls-bg-canvas-rgb'),
        shell: rgb('--ls-bg-shell-rgb'),
        surface: rgb('--ls-bg-surface-rgb'),
        elevated: rgb('--ls-bg-elevated-rgb'),
        inset: rgb('--ls-bg-inset-rgb'),

        border: {
          subtle: 'var(--ls-border-subtle)',
          DEFAULT: 'var(--ls-border-default)',
          default: 'var(--ls-border-default)',
          strong: 'var(--ls-border-strong)',
        },

        ink: {
          primary: rgb('--ls-ink-primary-rgb'),
          secondary: rgb('--ls-ink-secondary-rgb'),
          muted: rgb('--ls-ink-muted-rgb'),
          subtle: rgb('--ls-ink-subtle-rgb'),
        },

        accent: {
          DEFAULT: rgb('--ls-accent-rgb'),
          hover: rgb('--ls-accent-hover-rgb'),
          ink: rgb('--ls-accent-ink-rgb'),
          tint: 'var(--ls-accent-tint)',
          border: 'var(--ls-accent-border)',
        },

        bio: {
          DEFAULT: rgb('--ls-bio-rgb'),
          hover: rgb('--ls-bio-hover-rgb'),
          ink: rgb('--ls-bio-ink-rgb'),
          tint: 'var(--ls-bio-tint)',
          border: 'var(--ls-bio-border)',
        },

        warning: {
          DEFAULT: rgb('--ls-warning-rgb'),
          ink: rgb('--ls-warning-ink-rgb'),
          tint: 'var(--ls-warning-tint)',
          border: 'var(--ls-warning-border)',
        },

        danger: {
          DEFAULT: rgb('--ls-danger-rgb'),
          ink: rgb('--ls-danger-ink-rgb'),
          tint: 'var(--ls-danger-tint)',
          border: 'var(--ls-danger-border)',
        },
      },
      fontFamily: {
        sans: [
          '"Segoe UI Variable Text"',
          '"Segoe UI"',
          '"Microsoft YaHei UI"',
          '"PingFang SC"',
          'system-ui',
          '-apple-system',
          'sans-serif',
        ],
        mono: [
          '"Cascadia Mono"',
          '"JetBrains Mono"',
          'Consolas',
          'ui-monospace',
          'SFMono-Regular',
          'monospace',
        ],
      },
      borderRadius: {
        control: 'var(--ls-radius-control)',
        panel: 'var(--ls-radius-panel)',
      },
      boxShadow: {
        overlay: '0 20px 50px -12px rgba(2, 6, 14, 0.78), 0 0 0 1px var(--ls-border-default)',
        popover: '0 12px 28px -8px rgba(2, 6, 14, 0.65), 0 0 0 1px var(--ls-border-default)',
      },
      transitionTimingFunction: {
        studio: 'cubic-bezier(0.2, 0, 0, 1)',
      },
    },
  },
  plugins: [],
};
