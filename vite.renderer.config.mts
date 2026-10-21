import { defineConfig } from 'vite';
import path from 'path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Packaged builds load index.html from file://, where only a <meta> policy
// applies (Electron security checklist, item 7). Development skips it because
// Vite's dev server injects inline scripts for hot reload.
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
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
});
