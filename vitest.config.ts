import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

const alias = { '@': fileURLToPath(new URL('./src', import.meta.url)) };

export default defineConfig({
  test: {
    projects: [
      { resolve: { alias }, define: { __BUILD__: '"test"' }, test: { name: 'unit', include: ['tests/*.test.ts'] } },
      {
        // Needs the local backend: pnpm backend:up
        resolve: { alias },
        test: {
          name: 'sync',
          include: ['tests/sync/*.test.ts'],
          env: loadEnv('', process.cwd(), ''),
          testTimeout: 60_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
});
