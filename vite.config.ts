import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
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
        theme_color: '#143d30',
        background_color: '#f5f7f3',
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
        // PowerSync ships several storage engines and the app uses one (OPFSCoopSyncVFS).
        globIgnores: ['**/mc-wa-sqlite*', '**/wa-sqlite-async*', '**/{AccessHandlePool,IDBBatchAtomic,Memory,OPFSWriteAhead}VFS-*'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: '/index.html',
      },
    }),
  ],
});
