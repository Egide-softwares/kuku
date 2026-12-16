import { defineConfig } from '@playwright/test';

// Runs the built app, because the service worker that opens it offline only exists in a build.
// The backend must be up (pnpm backend:up). Set PW_CHANNEL= to use Playwright's own browser.
export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: true,
  workers: 2,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4173',
    channel: (process.env.PW_CHANNEL ?? 'chrome') || undefined,
    viewport: { width: 375, height: 740 },
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'pnpm build && pnpm preview',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
