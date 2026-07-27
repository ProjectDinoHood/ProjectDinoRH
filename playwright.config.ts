import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testIgnore: 'live-uniswap-customer-flow.spec.ts',
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'line',
  use: {
    baseURL: 'http://localhost:5180',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  projects: [
    {
      name: 'desktop-chromium',
      use: { ...devices['Desktop Chrome'] }
    },
    {
      name: 'desktop-firefox',
      use: { ...devices['Desktop Firefox'] }
    },
    {
      name: 'desktop-webkit',
      use: { ...devices['Desktop Safari'] }
    },
    {
      name: 'mobile-chromium',
      use: { ...devices['Pixel 5'], viewport: { width: 390, height: 844 } }
    },
    {
      name: 'mobile-webkit',
      use: { ...devices['iPhone 13'], viewport: { width: 390, height: 844 } }
    }
  ],
  webServer: [
    {
      command:
        'PORT=4199 DINO_LOCAL_APP_ORIGIN=http://localhost:5180 pnpm --filter @project-dino/api dev',
      url: 'http://127.0.0.1:4199/health',
      reuseExistingServer: false,
      timeout: 30_000
    },
    {
      command:
        'API_PROXY_TARGET=http://127.0.0.1:4199 pnpm --filter @project-dino/web exec vite preview --host 127.0.0.1 --port 5180',
      url: 'http://localhost:5180',
      reuseExistingServer: false,
      timeout: 30_000
    }
  ]
});
