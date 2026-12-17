import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// jsPDF can also draw web pages. This app does not ask it to.
const empty = fileURLToPath(new URL('./src/lib/empty.ts', import.meta.url));
const unused = { html2canvas: empty, canvg: empty, dompurify: empty };

export default defineConfig({
  define: { __BUILD__: JSON.stringify(new Date().toISOString().slice(0, 16)) },
  resolve: { alias: { ...unused, '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { port: 5173, strictPort: true },
  // PowerSync ships its own workers and WebAssembly, which pre-bundling would break.
  optimizeDeps: { exclude: ['@powersync/web'] },
  worker: { format: 'es' },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Kuku poultry farm',
        short_name: 'Kuku',
        description: 'Run your layer farm day to day, with or without internet.',
        theme_color: '#0e7d45',
        background_color: '#f7f9f6',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // The SQLite WebAssembly must be cached too, or the app would not open offline.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,wasm}'],
        // The PDF maker is only of use online, with a report.
        // PowerSync ships several storage engines and the app uses one (OPFSCoopSyncVFS).
        globIgnores: ['**/pdf-*', '**/mc-wa-sqlite*', '**/wa-sqlite-async*', '**/{AccessHandlePool,IDBBatchAtomic,Memory,OPFSWriteAhead}VFS-*'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: '/index.html',
        // On a server these share the app's address. A link from an email must reach them, not the cached app.
        navigateFallbackDenylist: [/^\/(auth|rest|storage|powersync)\//],
        importScripts: ['push-sw.js'],
      },
    }),
  ],
});
