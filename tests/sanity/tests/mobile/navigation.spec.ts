// SPDX-License-Identifier: EPL-2.0
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { buildNavigationHarnessBundle } from './navigation-harness-bundle'
import { openNavigator, workbenchReady } from './fixtures'

async function activate (target: Locator): Promise<void> {
  const use = test.info().project.use
  if (use.hasTouch === true || use.isMobile === true) await target.tap()
  else await target.click()
}

async function mountNavigation (page: Page, route = 'tracker/issue'): Promise<void> {
  const bundle = await buildNavigationHarnessBundle()
  await page.route('http://navigation.test/**', async (route) => {
    await route.fulfill({
      contentType: 'text/html',
      body: '<!DOCTYPE html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="app"></div>'
    })
  })
  await page.setViewportSize({ width: 680, height: 850 })
  await page.goto(`http://navigation.test/workbench/workspace/${route}`)
  await page.evaluate(() => {
    localStorage.setItem('hiddenNavigator', 'false')
  })
  await page.addScriptTag({ content: bundle })
  await expect(page.getByRole('button', { name: 'Show menu', exact: true })).toBeVisible()
}

test('Documents branch expansion stays open and current leaf selection closes once', async ({ page }) => {
  await mountNavigation(page, 'documents/leaf')
  const menu = page.getByRole('button', { name: 'Show menu', exact: true })
  const navigator = page.getByRole('dialog', { name: 'Navigator', exact: true })
  const url = page.url()
  for (const method of ['pointer', 'keyboard']) {
    await activate(menu)
    const chevron = navigator.locator('.hulyNavItem-chevron').first()
    await activate(chevron)
    await expect(navigator).toBeVisible()
    expect(page.url()).toBe(url)
    await activate(chevron)
    const leaf = navigator.locator('.hulyNavItem-container').filter({ hasText: 'Document leaf' })
    await expect(leaf).toHaveClass(/selected/)
    if (method === 'keyboard') {
      await leaf.focus()
      await page.keyboard.press('Enter')
    } else await activate(leaf)
    await expect(navigator).toHaveCount(0)
    await expect(menu).toBeFocused()
    expect(page.url()).toBe(url)
    expect(await page.evaluate(() => history.state.hulyOverlay)).toBeUndefined()
    expect(await page.evaluate(() => localStorage.getItem('hiddenNavigator'))).toBe('false')
  }
  await activate(menu)
  await activate(navigator.locator('.hulyNavItem-label').filter({ hasText: 'Document branch' }))
  await expect(navigator).toHaveCount(0)
  await expect(page).toHaveURL(/\/documents\/parent$/)
  await page.goBack()
  await expect(page).toHaveURL(url)
  await expect(navigator).toHaveCount(0)
  expect(await page.evaluate(() => history.state.hulyOverlay)).toBeUndefined()
})

test('component navigation keeps its popup parent through selection and Back', async ({ page }) => {
  await mountNavigation(page)
  await activate(page.getByRole('button', { name: 'Select test cases', exact: true }))
  const parent = page.getByRole('dialog', { name: 'Select test cases', exact: true })
  const trigger = parent.getByRole('button', { name: 'Test suites', exact: true })
  await expect(trigger).toBeVisible()
  const url = page.url()
  for (const close of ['selection', 'back', 'escape']) {
    await activate(trigger)
    const navigator = page.getByRole('dialog', { name: 'Test suites', exact: true })
    await expect(navigator).toBeVisible()
    await expect(page.locator('.adaptive-overlay')).toHaveCount(1)
    expect(await navigator.evaluate((element) => element.closest('[inert]') === null)).toBe(true)
    expect(await page.evaluate(() => history.state.hulyOverlay.level)).toBe(1)
    await activate(navigator.getByRole('button', { name: 'Expand folder' }))
    await expect(navigator).toBeVisible()
    const childTrigger = navigator.getByRole('button', { name: 'Open child selection' })
    await activate(childTrigger)
    const child = page.getByRole('dialog', { name: 'Child selection', exact: true })
    await expect(child.getByRole('textbox')).toBeFocused()
    expect(await navigator.evaluate((element) => element.closest('[inert]') !== null)).toBe(true)
    expect(await page.evaluate(() => history.state.hulyOverlay.level)).toBe(2)
    await activate(child.getByRole('button', { name: 'Replace selection' }))
    await expect(child.getByRole('textbox')).toBeFocused()
    if (close === 'back') await page.goBack()
    else await activate(child.getByRole('button', { name: 'Confirm selection' }))
    await expect(child).toHaveCount(0)
    await expect(childTrigger).toBeFocused()
    if (close === 'selection') await activate(navigator.getByRole('button', { name: 'Select folder' }))
    if (close === 'back') await page.goBack()
    if (close === 'escape') await page.keyboard.press('Escape')
    await expect(navigator).toHaveCount(0)
    await expect(parent).toBeVisible()
    await expect(trigger).toBeFocused()
    expect(await page.evaluate(() => history.state.hulyOverlay)).toBeUndefined()
    expect(page.url()).toBe(url)
  }
  await activate(trigger)
  await page.evaluate(() => {
    ;(window as Window & { navigationHarness?: { removeSelection: () => void } }).navigationHarness?.removeSelection()
  })
  await expect(page.locator('.adaptive-overlay')).toHaveCount(0)
  expect(await page.evaluate(() => history.state.hulyOverlay)).toBeUndefined()
  await activate(page.getByRole('button', { name: 'Select test cases', exact: true }))
  await activate(parent.getByRole('button', { name: 'Cancel' }))
  await expect(parent).toHaveCount(0)
})

for (const variant of ['inbox', 'notifications']) {
  test(`navigation without a model never opens an invisible overlay: ${variant}`, async ({ page }) => {
    await mountNavigation(page)
    const content = page.getByTestId('contentPanel')
    await activate(content.getByRole('button', { name: variant === 'inbox' ? 'Inbox' : 'Notifications', exact: true }))
    await expect(page).toHaveURL(new RegExp(`/${variant}$`))
    const menu = page.getByRole('button', { name: /^(Show|Hide) menu$/ })
    await expect(menu).toHaveCount(0)
    for (const width of [680, 720, 721, 1024, 1025, 680]) {
      await page.setViewportSize({ width, height: 850 })
      if (width <= 680) await expect(menu).toHaveCount(0)
      else await expect(menu).toBeVisible()
      await expect(page.locator('.adaptive-overlay')).toHaveCount(0)
      expect(await page.evaluate(() => history.state.hulyOverlay)).toBeUndefined()
      expect(await page.evaluate(() => localStorage.getItem('hiddenNavigator'))).toBe('false')
    }
    await page.goBack()
    await expect(page).toHaveURL(/\/tracker\/issue$/)
    await expect(page.getByRole('button', { name: 'Show menu', exact: true })).toBeVisible()
    await activate(page.getByRole('button', { name: 'Show menu', exact: true }))
    await expect(page.getByRole('dialog', { name: 'Navigator', exact: true })).toBeVisible()
  })
}

test('desktop module navigation follows the workbench menu without a workbench model', async ({ page }) => {
  await mountNavigation(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  // The fixture omits the production utility classes that stretch the desktop workbench.
  await page.locator('.workbench-container.inner').evaluate((element) => {
    element.style.minWidth = '1000px'
  })
  const content = page.getByTestId('contentPanel')
  await activate(content.getByRole('button', { name: 'Notifications', exact: true }))
  await expect(page).toHaveURL(/\/notifications$/)
  const navigation = content.getByRole('navigation', { name: 'Module navigation' })
  await expect(navigation).toBeVisible()
  await activate(page.getByRole('button', { name: 'Hide menu', exact: true }))
  await expect(navigation).toHaveCount(0)
  await activate(page.getByRole('button', { name: 'Show menu', exact: true }))
  await expect(navigation).toBeVisible()
  await expect(page.locator('.adaptive-overlay')).toHaveCount(0)
})

test('navigation closes on destination only', async ({ page }, info) => {
  const errors: string[] = []
  page.on('pageerror', (error) => {
    errors.push(error.message)
  })
  const bundle = await buildNavigationHarnessBundle()
  await page.route('http://navigation.test/**', async (route) => {
    await route.fulfill({
      contentType: 'text/html',
      body: '<!DOCTYPE html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="app"></div>'
    })
  })
  await page.goto('http://navigation.test/workbench/workspace/tracker/issue')
  await page.evaluate(() => {
    localStorage.setItem('hiddenNavigator', 'false')
    localStorage.removeItem('componentNavigator')
  })
  await page.setViewportSize({ width: 680, height: 850 })
  await page.addScriptTag({ content: bundle })
  expect(errors).toEqual([])
  await workbenchReady(page)
  const menu = page.getByRole('button', { name: /^(Show|Hide) menu$/ })
  await expect(menu).toHaveAttribute('id', 'app-workbench:string:ShowMenu')
  const content = page.getByTestId('contentPanel').getByRole('article', { name: 'Content' })
  await expect(content).toBeVisible()
  const draft = content.getByRole('textbox', { name: 'Draft' })
  await draft.fill('Preserved draft')
  await info.attach('navigation-ready', { body: 'Containers mounted', contentType: 'text/plain' })
  await expect(page.locator('.antiPanel-navigator')).toHaveCount(0)
  const url = page.url()
  await openNavigator(page)
  await expect(menu).toHaveAttribute('id', 'app-workbench:string:HideMenu')
  const navigator = page.getByRole('dialog', { name: 'Navigator', exact: true })
  await expect(navigator).toBeVisible()
  await activate(navigator.getByRole('button', { name: 'Expand project' }))
  await expect(navigator).toBeVisible()
  expect(page.url()).toBe(url)
  await activate(navigator.getByRole('button', { name: 'Open project' }))
  await expect(navigator).toHaveCount(0)
  await expect(page).toHaveURL(/\/tracker\/project$/)
  await expect(menu).toBeFocused()
  await page.goBack()
  await expect(page).toHaveURL(url)
  await expect(navigator).toHaveCount(0)

  const folders = page.getByRole('button', { name: 'Folders', exact: true })
  await activate(folders)
  const component = page.getByRole('dialog', { name: 'Folders', exact: true })
  await expect(component).toBeVisible()
  await activate(component.getByRole('button', { name: 'Expand folder' }))
  await expect(component).toBeVisible()
  await activate(component.getByRole('button', { name: 'Select folder' }))
  await expect(component).toHaveCount(0)
  await expect(folders).toBeFocused()
  expect(page.url()).toBe(url)
  await expect(draft).toHaveValue('Preserved draft')

  await activate(menu)
  await page.evaluate(() => {
    const harness = (window as Window & { navigationHarness?: { widget: () => void } }).navigationHarness
    harness?.widget()
  })
  await expect(navigator).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: 'Widget', exact: true })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(menu).toBeFocused()
  await activate(menu)
  await page.screenshot({ path: info.outputPath('navigator.png') })
  await page.keyboard.press('Escape')
  await expect(menu).toBeFocused()

  for (const width of [681, 720, 721, 900, 901, 1024, 1025, 680]) {
    await page.setViewportSize({ width, height: 850 })
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await page.evaluate(() => localStorage.getItem('hiddenNavigator'))).toBe('false')
    expect(await page.evaluate(() => localStorage.getItem('componentNavigator'))).toBeNull()
    await expect(draft).toHaveValue('Preserved draft')
  }
  await activate(content.getByRole('button', { name: 'Inbox', exact: true }))
  await expect(page).toHaveURL(/\/inbox$/)
  await expect(content).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(errors).toEqual([])
})
