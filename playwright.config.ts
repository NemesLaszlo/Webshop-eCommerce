import { defineConfig, devices } from '@playwright/test'
import { SHOP_URL } from './tests/e2e/support/settings.ts'

const isCI = Boolean(process.env.CI)
/** Small phones are 360 pixels wide. */
const phone = { width: 360, height: 740 }

/** The built shop in real browsers, without the internet and without a key. Everything runs in Chromium, and what matters most in the others too. */
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: isCI,
  // A test that fails now and then has to be seen.
  retries: 0,
  timeout: 30_000,
  // Browsers are heavy: with more at once, a run takes longer, and tests in Firefox and WebKit run into their limit.
  workers: 2,
  reporter: isCI ? [['github'], ['html', { open: 'never' }]] : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: SHOP_URL,
    locale: 'en-US',
    contextOptions: { reducedMotion: 'reduce' },
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', grep: /@everywhere/, use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', grep: /@everywhere/, use: { ...devices['Desktop Safari'] } },
    { name: 'phone-chromium', grep: /@everywhere/, use: { ...devices['Pixel 7'], viewport: phone } },
    { name: 'phone-webkit', grep: /@everywhere/, use: { ...devices['iPhone 15'], viewport: phone } },
  ],
  webServer: {
    command: 'npm run build && node tests/e2e/support/server.ts',
    url: `${SHOP_URL}/health/ready`,
    // Another run would share its database.
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
