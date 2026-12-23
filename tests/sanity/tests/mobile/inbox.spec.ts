// SPDX-License-Identifier: EPL-2.0
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { buildInboxHarnessBundle } from './inbox-harness-bundle'

interface InboxHarnessWindow extends Window {
  inboxHarness: {
    navigator: (visible: boolean) => void
    entries: (present: boolean) => void
    route: (detail: boolean) => void
    readCount: number
    restores: number
  }
}

async function control (page: Page, action: 'navigator' | 'entries' | 'route', value: boolean): Promise<void> {
  await page.evaluate(
    ({ action, value }) => {
      ;(window as unknown as InboxHarnessWindow).inboxHarness[action](value)
    },
    { action, value }
  )
}

// The containers and viewport observer are real; data, resolvers and child views are controlled.
// Application integration and notification mutations require separate acceptance coverage.
for (const variant of ['notifications', 'inbox']) {
  test(`inbox never blanks when navigator closes: ${variant}`, async ({ page }, info) => {
    const errors: string[] = []
    page.on('pageerror', (error) => {
      errors.push(error.message)
    })
    const bundle = await buildInboxHarnessBundle()
    await page.route('http://inbox.test/**', async (route) => {
      const script = route.request().url().endsWith('/harness.js')
      await route.fulfill({
        contentType: script ? 'text/javascript' : 'text/html',
        body: script
          ? bundle
          : '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><script defer src="/harness.js"></script>'
      })
    })
    await page.setViewportSize({ width: 480, height: 900 })
    await page.goto(`http://inbox.test/?variant=${variant}`)
    await control(page, 'navigator', true)
    const list = page.locator('.fixture-list')
    const detail = page.getByRole('article', { name: 'Issue detail' })
    await expect(list).toBeVisible()
    expect(errors).toEqual([])
    await info.attach('inbox-ready', {
      body: JSON.stringify({ variant, mounted: true }),
      contentType: 'application/json'
    })
    await control(page, 'navigator', false)
    await expect(list, 'the compact list must remain visible with the navigator closed').toBeVisible()
    expect(await list.evaluate((element) => element.closest('.antiPanel-navigator'))).toBeNull()
    await expect(page.getByTestId('inbox-separator')).toHaveCount(0)

    for (const entries of [true, false]) {
      await control(page, 'entries', entries)
      for (const navigator of [true, false]) {
        await control(page, 'navigator', navigator)
        for (const selected of [false, true]) {
          await control(page, 'route', selected)
          if (selected) {
            await expect(detail).toBeVisible()
            await expect(list).toBeHidden()
          } else {
            await expect(detail).toBeHidden()
            if (entries) await expect(list).toBeVisible()
            else await expect(page.getByText('No notifications', { exact: true })).toBeVisible()
          }
        }
      }
    }

    await control(page, 'entries', true)
    await control(page, 'route', false)
    if (variant === 'notifications') {
      await page.getByRole('button', { name: 'Unread', exact: true }).click()
      await expect(page.getByRole('button', { name: 'Unread', exact: true })).toHaveAttribute('aria-pressed', 'true')
    }
    await list.getByLabel('List filter').selectOption('Unread')
    const scroller = variant === 'notifications' ? page.locator('.fixture-scroll') : list
    if (variant === 'inbox') {
      await list.evaluate((element) => {
        element.style.cssText = 'height:300px;overflow:auto'
      })
    }
    await scroller.evaluate((element) => {
      element.scrollTop = 200
    })
    const scroll = await scroller.evaluate((element) => element.scrollTop)
    expect(scroll).toBeGreaterThan(0)
    await list.evaluate((element) => {
      element.dataset.identity = 'retained'
    })
    const open = list.getByRole('button', { name: 'Open issue 4', exact: true })
    if (info.project.use.hasTouch) await open.tap()
    else await open.click()
    await expect(detail).toBeVisible()
    await expect(list).toBeHidden()
    await expect
      .poll(async () => await page.evaluate(() => (window as unknown as InboxHarnessWindow).inboxHarness.readCount))
      .toBeGreaterThan(0)
    await page.goBack()
    await expect(list).toBeVisible()
    await expect(detail).toBeHidden()
    await expect(list).toHaveAttribute('data-identity', 'retained')
    await expect(list.getByLabel('List filter')).toHaveValue('Unread')
    if (variant === 'notifications') {
      await expect(page.getByRole('button', { name: 'Unread', exact: true })).toHaveAttribute('aria-pressed', 'true')
    }
    expect(await scroller.evaluate((element) => element.scrollTop)).toBe(scroll)
    expect(await page.evaluate(() => (window as unknown as InboxHarnessWindow).inboxHarness.restores)).toBe(1)
    await expect(list.getByRole('button', { name: 'Mark unread' }).first()).toBeVisible()
    await expect(list.getByRole('button', { name: 'Archive' }).first()).toBeVisible()

    for (const width of [680, 681, 720, 721, 900, 901, 1024, 1025, 480]) {
      await page.setViewportSize({ width, height: 900 })
      await control(page, 'route', true)
      await expect(detail).toBeVisible()
      if (width <= 680) await expect(list).toBeHidden()
      else await expect(list).toBeVisible()
      await control(page, 'route', false)
      await expect(list).toBeVisible()
      await expect(list).toHaveAttribute('data-identity', 'retained')
    }
    await page.setViewportSize({ width: 900, height: 480 })
    await control(page, 'route', true)
    await expect(detail).toBeVisible()
    const touch = await page.evaluate(() => navigator.maxTouchPoints > 0 || matchMedia('(any-pointer: coarse)').matches)
    if (touch) await expect(list).toBeHidden()
    else await expect(list).toBeVisible()
    await control(page, 'route', false)
    await expect(list).toBeVisible()
    await expect(list).toHaveAttribute('data-identity', 'retained')
    await page.setViewportSize({ width: 480, height: 900 })
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%'
    })
    await expect(list).toBeVisible()
    await page.screenshot({ path: info.outputPath(`${variant}-list.png`) })

    // A fresh document opens the notification target without first visiting its list.
    await page.goto(`http://inbox.test/?variant=${variant}&detail`)
    await expect(detail).toBeVisible()
    await expect(list).toBeHidden()
    await detail.getByRole('button', { name: 'Close detail' }).click()
    await expect(list).toBeVisible()
    await expect(detail).toBeHidden()
    expect(errors).toEqual([])
    await page.screenshot({ path: info.outputPath(`${variant}-returned.png`) })
  })
}
