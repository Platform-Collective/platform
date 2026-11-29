// SPDX-License-Identifier: EPL-2.0
import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { buildHarnessBundle } from './harness-bundle'

test('overlay closes once and restores focus', async ({ page }, testInfo) => {
  const bundle = await buildHarnessBundle()
  await page.route('http://overlay.test/**', async (route) => {
    const script = route.request().url().endsWith('/harness.js')
    await route.fulfill({
      contentType: script ? 'text/javascript' : 'text/html',
      body: script ? bundle : await readFile(path.join(__dirname, 'harness.html'), 'utf8')
    })
  })
  await page.goto('http://overlay.test/issue?overlay#details')
  const trigger = page.getByRole('button', { name: 'Open properties', exact: true })
  await expect(trigger).toBeVisible()
  await testInfo.attach('overlay-ready', { body: JSON.stringify({ ready: true }), contentType: 'application/json' })
  const url = page.url()
  await page.evaluate(() => {
    history.replaceState({ application: { issue: 'selected' } }, '')
  })
  const dialog = page.getByRole('dialog', { name: 'Properties', exact: true })
  const close = dialog.getByRole('button', { name: 'Close overlay', exact: true })
  const background = page.getByRole('main', { name: 'Background content', includeHidden: true })
  await page.getByRole('textbox', { name: 'Background draft' }).fill('Preserved draft')
  await trigger.click()
  await expect(dialog).toBeVisible()
  await expect(close).toBeFocused()
  expect(await background.evaluate((node: HTMLElement) => node.inert)).toBe(true)
  expect(await page.evaluate(() => history.state.application)).toEqual({ issue: 'selected' })
  await expect(dialog.getByRole('textbox', { name: 'Overlay draft' })).toHaveValue('Preserved draft')
  await page.keyboard.press('Shift+Tab')
  await expect(dialog.getByRole('button', { name: 'Allow closing now' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(close).toBeFocused()
  await dialog.getByRole('button', { name: 'Open selection' }).click()
  const child = page.getByRole('dialog', { name: 'Child selection' })
  await expect(child).toBeVisible()
  await expect(child.getByRole('textbox', { name: 'Selection' })).toBeFocused()
  await child.getByRole('textbox').fill('Selected')
  await page.screenshot({ path: testInfo.outputPath('child-selection.png') })
  await page.goBack()
  await expect(child).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Open selection' })).toBeFocused()
  await page.goBack()
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
  expect(page.url()).toBe(url)
  expect(await background.evaluate((node: HTMLElement) => node.inert)).toBe(false)

  // Escape, touch/click dismissal and browser Back share the same close guard.
  for (const method of ['escape', 'button', 'backdrop', 'back']) {
    await page.setViewportSize({ width: 1025, height: 800 })
    await trigger.click()
    await dialog.getByRole('checkbox', { name: 'Allow closing', exact: true }).uncheck()
    if (method === 'escape') await page.keyboard.press('Escape')
    if (method === 'button') await close.click()
    if (method === 'backdrop') await page.locator('.adaptive-overlay > .backdrop').click({ position: { x: 5, y: 5 } })
    if (method === 'back') await page.goBack()
    await expect(dialog).toBeVisible()
    expect(page.url()).toBe(url)
    await dialog.getByRole('checkbox', { name: 'Allow closing', exact: true }).check()
    if (method === 'escape') await page.keyboard.press('Escape')
    if (method === 'button') await close.click()
    if (method === 'backdrop') await page.locator('.adaptive-overlay > .backdrop').click({ position: { x: 5, y: 5 } })
    if (method === 'back') await page.goBack()
    await expect(dialog).toHaveCount(0)
    await expect(trigger).toBeFocused()
  }

  for (const size of [
    { width: 393, height: 852 },
    { width: 852, height: 393 },
    { width: 680, height: 800 }
  ]) {
    await page.setViewportSize(size)
    await trigger.click()
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%'
    })
    const box = await close.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.width).toBeGreaterThanOrEqual(44)
    expect(box!.height).toBeGreaterThanOrEqual(44)
    await expect(close).toBeInViewport()
    await page.screenshot({ path: testInfo.outputPath(`overlay-${size.width}.png`) })
    await close.click()
    await expect(trigger).toBeFocused()
  }
  await page.evaluate(() => {
    document.documentElement.style.fontSize = ''
  })
  await trigger.click()
  await dialog.getByRole('button', { name: 'Open selection' }).click()
  // A submenu replacement closes and opens synchronously in the same event.
  await child.getByRole('button', { name: 'Replace selection' }).click()
  await expect(child).toHaveCount(1)
  await expect(child.getByRole('textbox')).toBeFocused()
  await child.getByRole('button', { name: 'Confirm selection' }).click()
  await expect(child).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await page.goBack()
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()

  await trigger.click()
  await dialog.getByRole('button', { name: 'Switch navigator' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await page.goBack()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(page.url()).toBe(url)

  await trigger.click()
  await dialog.getByRole('checkbox', { name: 'Allow closing', exact: true }).uncheck()
  await dialog.getByRole('button', { name: 'Go to destination' }).click()
  await expect(dialog).toBeVisible()
  expect(page.url()).toBe(url)
  await dialog.getByRole('checkbox', { name: 'Allow closing', exact: true }).check()
  await dialog.getByRole('button', { name: 'Go to destination' }).click()
  await expect(page).toHaveURL('http://overlay.test/destination')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(url)
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // A guard temporarily restores the overlay entry, then must replay the exact
  // destination of a Back that crossed both the overlay and an application page.
  await page.evaluate((issueUrl) => {
    history.replaceState({ application: { issue: 'previous' } }, '', '/previous?filter=kept#anchor')
    history.pushState({ application: { issue: 'selected' } }, '', issueUrl)
  }, url)
  await trigger.click()
  await expect(dialog).toBeVisible()
  await page.evaluate(() => {
    history.go(-2)
  })
  await expect(dialog).toHaveCount(0)
  await expect(page).toHaveURL('http://overlay.test/previous?filter=kept#anchor')
  expect(await page.evaluate(() => history.state.application)).toEqual({ issue: 'previous' })
  expect(await page.evaluate(() => history.state.hulyOverlay)).toBeUndefined()
  await expect(trigger).toBeFocused()
  await page.screenshot({ path: testInfo.outputPath('guarded-back-destination.png') })

  // Loading a deep link does not open a UI overlay or push a history entry.
  await page.addInitScript(() => {
    const push = history.pushState.bind(history)
    history.pushState = (data, unused, destination) => {
      performance.mark('application-history-push')
      push(data, unused, destination)
    }
  })
  await page.goto(url)
  await expect(trigger).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await page.evaluate(() => history.state.hulyOverlay)).toBeUndefined()
  expect(await page.evaluate(() => performance.getEntriesByName('application-history-push'))).toHaveLength(0)
  await page.reload()
  await expect(trigger).toBeVisible()
  expect(await page.evaluate(() => performance.getEntriesByName('application-history-push'))).toHaveLength(0)
  expect(await page.evaluate(() => history.state.hulyOverlay)).toBeUndefined()
})
