// SPDX-License-Identifier: EPL-2.0
import { devices, expect, test } from '@playwright/test'
import { PlatformSetting, PlatformURI } from '../utils'

const { defaultBrowserType: chromium, ...phone } = devices['Pixel 7']

test.describe('Compact settings entry', () => {
  test.use({ ...phone, browserName: chromium, storageState: PlatformSetting })

  test('shows the Settings navigator on each visit from the account menu', async ({ page }) => {
    await page.goto(`${PlatformURI}/workbench/sanity-ws/tracker`)
    const enterSettings = async (): Promise<void> => {
      await page.getByRole('button', { name: 'More', exact: true }).tap()
      await page.getByRole('button', { name: 'Account', exact: true }).tap()
      await page.getByText('Settings', { exact: true }).last().tap()
      await expect(page).toHaveURL(/\/workbench\/sanity-ws\/setting\/?$/)
      await expect(page.locator('.antiPanel-navigator').getByText('Settings', { exact: true }).first()).toBeVisible()
    }
    await enterSettings()
    await page.getByRole('link', { name: 'Issues', exact: true }).tap()
    await expect(page).toHaveURL(/\/workbench\/sanity-ws\/tracker/)
    await enterSettings()
  })
})
