// SPDX-License-Identifier: EPL-2.0

import { expect, test } from '@playwright/test'
import { IssuesPage } from '../model/tracker/issues-page'
import { PlatformSetting } from '../utils'
import { navigate } from './tracker.utils'

test.use({
  storageState: PlatformSetting,
  // Without a saved choice the interface follows the browser language. The test branding has no German.
  locale: 'fr-FR'
})

test('keeps localized view option controls inside a narrow menu', async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 640 })
  await navigate(page)

  const issuesPage = new IssuesPage(page)
  await issuesPage.clickView()
  const menu = page.locator('.view-options-scroll')
  await expect(menu).toBeVisible()

  const orderDirection = '.ordering button[data-id="orderDirection"]'
  const controlSelectors = [
    '.grouping > div > button',
    '.ordering button:not([data-id="orderDirection"])',
    '.viewoption-other > div > button',
    '.viewoption-other .toggle-switch'
  ]
  for (const selector of controlSelectors) {
    await expect(menu.locator(selector).first()).toBeVisible()
  }

  const longLabel = menu
    .locator('.viewoption-other > .overflow-label')
    .filter({ hasText: 'Afficher la somme des estimations dans les groupes' })
  await expect(longLabel).toBeVisible()
  await expect
    .poll(async () => await longLabel.evaluate((element) => element.getBoundingClientRect().height))
    .toBeGreaterThan(20)

  const menuBox = await menu.boundingBox()
  expect(menuBox).not.toBeNull()
  expect(menuBox?.width).toBeLessThanOrEqual(249)
  await expect
    .poll(async () => await menu.evaluate((element) => element.scrollWidth <= element.clientWidth + 1))
    .toBe(true)

  const controls = menu.locator([...controlSelectors, orderDirection].join(', '))
  for (const control of await controls.all()) {
    await expect(control).toBeVisible()
    await expect(control).toBeInViewport({ ratio: 1 })
    const controlBox = await control.boundingBox()
    expect(controlBox).not.toBeNull()
    if (menuBox != null && controlBox != null) {
      expect(controlBox.x).toBeGreaterThanOrEqual(menuBox.x - 1)
      expect(controlBox.x + controlBox.width).toBeLessThanOrEqual(menuBox.x + menuBox.width + 1)
    }
  }
})
