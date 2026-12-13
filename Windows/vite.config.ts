import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// Content-Security-Policy for the packaged renderer. Only applied to production builds because
// the Vite dev server relies on inline scripts for React Fast Refresh.
// https: in img-src is for the sample-library artwork shown before any folder is added.
const BACKEND = 'http://127.0.0.1:48201';
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${BACKEND} https:`,
  `media-src 'self' blob: ${BACKEND}`,
  `connect-src 'self' ${BACKEND}`,
  "font-src 'self' data:",
  "object-src 'none'"
].join('; ');

const cspPlugin = (): Plugin => ({
  name: 'localshelf-csp',
  apply: 'build',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' }
  ]
});

export default defineConfig({
  plugins: [react(), cspPlugin()],
  base: './',
  root: path.resolve(__dirname, 'frontend'),
  build: {
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true,
  },
  server: {
    port: 5173
  }
});
