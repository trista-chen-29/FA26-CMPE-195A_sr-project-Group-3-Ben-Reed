import { defineConfig } from 'vite';
import path from 'path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Packaged builds get the policy as a <meta> tag (Electron security checklist,
// item 7). It covers the page, not workers. Development skips it because Vite's
// dev server injects inline scripts for hot reload.
const contentSecurityPolicy = [
  "default-src 'self'",
  'media-src blob:', // recorded audio plays from object URLs
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

// https://vitejs.dev/config
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'content-security-policy',
      apply: 'build',
      transformIndexHtml: () => [
        {
          tag: 'meta',
          attrs: {
            'http-equiv': 'Content-Security-Policy',
            content: contentSecurityPolicy,
          },
          injectTo: 'head-prepend',
        },
      ],
    },
  ],
  // Matches src/main/app-protocol.ts, so dev is cross-origin isolated too.
  server: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
});
