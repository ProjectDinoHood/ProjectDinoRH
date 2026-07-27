import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: 'live-uniswap-customer-flow.spec.ts',
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  reporter: 'line',
  use: {
    baseURL: 'http://localhost:5181',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  projects: [
    {
      name: 'live-desktop-chromium',
      use: { ...devices['Desktop Chrome'] }
    }
  ],
  webServer: [
    {
      command:
        'PORT=4198 DINO_APP_ORIGIN=http://localhost:5181 pnpm --filter @project-dino/api exec tsx e2e/live-uniswap-fixture-server.ts',
      url: 'http://127.0.0.1:4198/health',
      reuseExistingServer: false,
      timeout: 30_000
    },
    {
      command:
        'VITE_DINO_TRACK_B_MODE=uniswap_live pnpm --filter @project-dino/web build && API_PROXY_TARGET=http://127.0.0.1:4198 pnpm --filter @project-dino/web exec vite preview --host 127.0.0.1 --port 5181',
      url: 'http://localhost:5181',
      reuseExistingServer: false,
      timeout: 30_000
    }
  ]
});
