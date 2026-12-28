// SPDX-License-Identifier: EPL-2.0
import { devices, expect, test } from '@playwright/test'
import { PlatformSetting, PlatformURI } from '../utils'

const { viewport, isMobile, userAgent, hasTouch, deviceScaleFactor } = devices['Pixel 7']
test.use({ viewport, isMobile, userAgent, hasTouch, deviceScaleFactor, storageState: PlatformSetting })

test.describe('Compact settings entry', () => {
  test('returns to the Settings navigator from a Settings page through the account menu', async ({ page }) => {
    await page.goto(`${PlatformURI}/workbench/sanity-ws/tracker`)
    const enterSettings = async (): Promise<void> => {
      await page.getByRole('button', { name: 'More', exact: true }).tap()
      await page.getByRole('button', { name: 'Account', exact: true }).tap()
      await page.locator('.ap-menuItem').getByText('Settings', { exact: true }).tap()
      await expect(page).toHaveURL(/\/workbench\/sanity-ws\/setting\/?$/)
      await expect(page.locator('.antiPanel-navigator').getByText('Settings', { exact: true }).first()).toBeVisible()
    }
    await enterSettings()
    await page.locator('.antiPanel-navigator').getByText('Profile', { exact: true }).tap()
    await expect(page).toHaveURL(/\/workbench\/sanity-ws\/setting\/profile/)
    await expect(page.locator('.antiPanel-navigator').getByText('Settings', { exact: true })).toBeHidden()
    await enterSettings()
  })
})
