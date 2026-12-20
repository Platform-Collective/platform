// SPDX-License-Identifier: EPL-2.0

import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: __dirname,
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    browserName: 'chromium',
    headless: true
  },
  projects: [
    {
      name: 'touch',
      use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true }
    },
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1000, height: 800 } }
    }
  ]
})
