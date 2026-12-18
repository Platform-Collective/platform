// SPDX-License-Identifier: EPL-2.0
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { buildHarnessBundle } from './harness-bundle'
import { buildRootHarnessBundle } from './root-harness-bundle'

interface FormViewportWindow extends Window {
  setFormViewport: (height: number, top: number, left: number, scale: number) => void
}

async function visibleViewport (page: Page, height: number, top = 0, left = 0, scale = 1): Promise<void> {
  await page.evaluate(
    ({ height, top, left, scale }) => {
      ;(window as unknown as FormViewportWindow).setFormViewport(height, top, left, scale)
    },
    { height, top, left, scale }
  )
}

async function bounds (
  element: Locator
): Promise<{ top: number, bottom: number, left: number, right: number, height: number }> {
  return await element.evaluate((node) => {
    const { top, bottom, left, right, height } = node.getBoundingClientRect()
    return { top, bottom, left, right, height }
  })
}

test('footer remains above keyboard', async ({ page }, testInfo) => {
  const bundle = await buildHarnessBundle()
  await page.route('http://form.test/**', async (route) => {
    const script = route.request().url().endsWith('/harness.js')
    await route.fulfill({
      contentType: script ? 'text/javascript' : 'text/html',
      body: script ? bundle : await readFile(path.join(__dirname, 'harness.html'), 'utf8')
    })
  })
  await page.addInitScript(() => {
    // Geometry and composition events simulate a keyboard; they do not invoke a native IME.
    if (window.location.search.includes('fallback')) {
      Object.defineProperty(window, 'visualViewport', { value: null, configurable: true })
      return
    }
    class FormViewport extends EventTarget {
      height = window.innerHeight
      offsetTop = 0
      offsetLeft = 0
      scale = 1
    }
    const visual = new FormViewport()
    Object.defineProperty(window, 'visualViewport', { value: visual, configurable: true })
    ;(window as unknown as FormViewportWindow).setFormViewport = (height, offsetTop, offsetLeft, scale) => {
      Object.assign(visual, { height, offsetTop, offsetLeft, scale })
      visual.dispatchEvent(new Event('resize'))
      visual.dispatchEvent(new Event('scroll'))
    }
  })
  await page.setViewportSize({ width: 480, height: 900 })
  await page.goto('http://form.test/?form')
  const form = page.getByRole('region', { name: 'Draft form' })
  const editor = form.getByRole('textbox', { name: 'Description' })
  const action = form.getByRole('button', { name: 'Continue', exact: true })
  const footer = form.locator('footer')
  const content = form.locator('.adaptive-form-content')
  await expect(editor).toBeVisible()
  await expect(action).toBeAttached()
  await editor.fill('Long draft 日本語\n'.repeat(80))
  await editor.evaluate((node: HTMLTextAreaElement) => {
    node.dataset.identity = 'original'
    node.focus()
    node.setSelectionRange(5, 10)
    node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '日' }))
  })
  await testInfo.attach('form-ready', { body: JSON.stringify({ ready: true }), contentType: 'application/json' })
  await visibleViewport(page, 320, 42)
  await expect
    .poll(async () => (await bounds(footer)).bottom, 'footer must fit the visible keyboard viewport')
    .toBeLessThanOrEqual(362)
  await page.evaluate(() => {
    for (const [edge, value] of Object.entries({ top: 11, right: 17, bottom: 23, left: 29 })) {
      document.documentElement.style.setProperty(`--safe-area-inset-${edge}`, `${value}px`)
    }
  })
  const checkGeometry = async (height: number, top = 0, left = 0, scale = 1): Promise<void> => {
    await visibleViewport(page, height, top, left, scale)
    await expect.poll(async () => (await bounds(form)).height).toBeCloseTo(height, 0)
    const frame = await bounds(form)
    expect(frame.top).toBeCloseTo(top, 0)
    expect(frame.left).toBeCloseTo(left, 0)
    expect(frame.right - frame.left).toBeCloseTo(page.viewportSize()!.width / scale, 0)
    const head = await bounds(form.locator('header'))
    const foot = await bounds(footer)
    const body = await bounds(content)
    expect(head.top - frame.top).toBeCloseTo(11, 0)
    expect(head.left - frame.left).toBeCloseTo(29, 0)
    expect(frame.right - head.right).toBeCloseTo(17, 0)
    expect(frame.bottom - foot.bottom).toBeCloseTo(23, 0)
    expect(body.top).toBeCloseTo(head.bottom, 0)
    expect(body.bottom).toBeCloseTo(foot.top, 0)
    expect(
      await form.evaluate((node) => {
        const css = getComputedStyle(node)
        return [css.paddingTop, css.paddingRight, css.paddingBottom, css.paddingLeft]
      })
    ).toEqual(['11px', '17px', '23px', '29px'])
    expect(await editor.evaluate((node) => parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(16)
    const button = await action.boundingBox()
    expect(button!.height).toBeGreaterThanOrEqual(44)
    expect(button!.width).toBeGreaterThanOrEqual(44)
    expect(
      await action.evaluate((node) => {
        const box = node.getBoundingClientRect()
        return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      })
    ).toBe(true)
  }
  await checkGeometry(320, 42)
  await page.screenshot({ path: testInfo.outputPath('keyboard-insets.png') })
  expect(
    await editor.evaluate((node: HTMLTextAreaElement) => ({
      identity: node.dataset.identity,
      focus: document.activeElement === node,
      start: node.selectionStart,
      end: node.selectionEnd
    }))
  ).toEqual({ identity: 'original', focus: true, start: 5, end: 10 })
  await checkGeometry(320, 42, 12, 1.25)
  const viewportMeta = await page.locator('meta[name="viewport"]').getAttribute('content')
  expect(viewportMeta).toContain('viewport-fit=cover')
  expect(viewportMeta).not.toMatch(/user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(?:\D|$)/)
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%'
  })
  await checkGeometry(400, 10)
  await page.screenshot({ path: testInfo.outputPath('text-zoom.png') })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = ''
  })
  for (const size of [
    { width: 900, height: 480 },
    { width: 480, height: 900 }
  ]) {
    await page.setViewportSize(size)
    await visibleViewport(page, size.height)
    await expect(editor).toHaveValue('Long draft 日本語\n'.repeat(80))
    expect(await editor.getAttribute('data-identity')).toBe('original')
  }
  for (const width of [680, 681, 720, 721, 900, 901, 1024, 1025, 480]) {
    await page.setViewportSize({ width, height: 900 })
    await visibleViewport(page, 900)
    if (width <= 680) await expect(form).toHaveClass(/compact/)
    else await expect(form).not.toHaveClass(/compact/)
    expect(
      await editor.evaluate((node: HTMLTextAreaElement) => ({
        identity: node.dataset.identity,
        focus: document.activeElement === node,
        start: node.selectionStart,
        end: node.selectionEnd
      }))
    ).toEqual({ identity: 'original', focus: true, start: 5, end: 10 })
  }
  await checkGeometry(500)
  await content.evaluate((node) => {
    node.scrollTop = node.scrollHeight
  })
  expect((await bounds(form.getByTestId('last-field'))).bottom).toBeLessThanOrEqual((await bounds(footer)).top)
  expect(await content.evaluate((node) => node.scrollTop)).toBeGreaterThan(0)
  expect(await page.evaluate(() => document.scrollingElement!.scrollHeight)).toBeLessThanOrEqual(900)
  await editor.evaluate((node) =>
    node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '日本語' }))
  )
  await expect(form.getByRole('status', { name: 'Action count' })).toHaveText('0')
  await form.getByRole('button', { name: 'Toggle busy' }).click()
  await expect(form).toHaveAttribute('aria-busy', 'true')
  await expect(editor).toBeEnabled()
  await action.click()
  await expect(form.getByRole('status', { name: 'Action count' })).toHaveText('1')
  await page.screenshot({ path: testInfo.outputPath('scrolled-footer.png') })

  // Desktop flow keeps its containing layout and native keyboard navigation.
  await page.setViewportSize({ width: 1025, height: 900 })
  await visibleViewport(page, 900)
  await expect(form).not.toHaveClass(/compact/)
  expect(await form.evaluate((node) => getComputedStyle(node).position)).not.toBe('fixed')
  await editor.focus()
  await page.keyboard.press('Tab')
  await expect(action).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(form.getByRole('status', { name: 'Action count' })).toHaveText('2')
  await page.screenshot({ path: testInfo.outputPath('desktop.png') })

  await page.setViewportSize({ width: 480, height: 900 })
  await page.goto('http://form.test/?form&fallback')
  await editor.fill('Draft without VisualViewport')
  await page.setViewportSize({ width: 480, height: 360 })
  await expect.poll(async () => (await bounds(footer)).bottom).toBeLessThanOrEqual(360)
  await expect(editor).toHaveValue('Draft without VisualViewport')
  await page.screenshot({ path: testInfo.outputPath('fallback.png') })
})

test('existing views and forms own safe areas once', async ({ page }, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', (error) => {
    errors.push(error.message)
  })
  const bundle = await buildRootHarnessBundle()
  await page.route('http://root.test/**', async (route) => {
    const script = route.request().url().endsWith('/harness.js')
    await route.fulfill({
      contentType: script ? 'text/javascript' : 'text/html',
      body: script ? bundle : await readFile(path.join(__dirname, 'harness.html'), 'utf8')
    })
  })
  await page.setViewportSize({ width: 480, height: 900 })
  await page.goto('http://root.test/')
  const root = page.locator('#ui-root')
  const app = root.locator('.app')
  const editor = page.getByRole('textbox', { name: 'Legacy draft' })
  await editor.fill('Keep this draft')
  await testInfo.attach('root-ready', { body: 'Root mounted', contentType: 'text/plain' })

  const insets = { top: 11, right: 17, bottom: 23, left: 29 }
  const setInsets = async (value: typeof insets): Promise<void> => {
    await page.evaluate((edges) => {
      for (const [edge, amount] of Object.entries(edges)) {
        document.documentElement.style.setProperty(`--safe-area-inset-${edge}`, `${amount}px`)
      }
    }, value)
  }
  const checkShell = async (edges = insets): Promise<void> => {
    const frame = await bounds(root)
    const content = await bounds(app)
    expect(content.left - frame.left).toBeCloseTo(edges.left, 0)
    expect(frame.right - content.right).toBeCloseTo(edges.right, 0)
    expect(content.top - frame.top).toBeCloseTo(edges.top + 36, 0)
    expect(frame.bottom - content.bottom).toBeCloseTo(edges.bottom, 0)
    const workspace = await bounds(page.getByRole('button', { name: 'Workspace', exact: true }))
    const menu = await bounds(page.getByRole('button', { name: 'Menu', exact: true }))
    expect(workspace.top).toBeCloseTo(edges.top + 4, 0)
    expect(workspace.left).toBeCloseTo(edges.left + 4, 0)
    expect(menu.top).toBeCloseTo(edges.top + 4, 0)
    expect(menu.left).toBeCloseTo(edges.left + 36, 0)
    expect(await root.evaluate((node) => node.scrollHeight)).toBeLessThanOrEqual(Math.ceil(frame.height))
    expect(await page.evaluate(() => document.scrollingElement!.scrollWidth)).toBeLessThanOrEqual(
      page.viewportSize()!.width
    )
  }
  await setInsets(insets)
  await checkShell()
  await page.getByRole('button', { name: 'Open form' }).click()
  expect(errors).toEqual([])
  const form = page.getByRole('region', { name: 'Nested form' })
  const formEditor = form.getByRole('textbox', { name: 'Form draft' })
  await formEditor.focus()
  await formEditor.evaluate((node: HTMLTextAreaElement) => {
    node.dataset.identity = 'same'
    node.setSelectionRange(2, 6)
  })
  for (const size of [
    { width: 480, height: 900 },
    { width: 900, height: 480 },
    { width: 1025, height: 900 },
    { width: 480, height: 900 }
  ]) {
    await page.setViewportSize(size)
    const edges = size.width > size.height ? { top: 0, right: 31, bottom: 13, left: 37 } : insets
    await setInsets(edges)
    await expect.poll(async () => (await bounds(root)).height).toBe(size.height)
    await checkShell(edges)
    const compact = await form.evaluate((node) => node.classList.contains('compact'))
    const frame = await bounds(form)
    const content = await bounds(app)
    if (compact) {
      expect(frame.left).toBe(0)
      expect(frame.right).toBe(size.width)
      expect(
        await form.evaluate((node) => {
          const css = getComputedStyle(node)
          return [css.paddingTop, css.paddingRight, css.paddingBottom, css.paddingLeft]
        })
      ).toEqual([edges.top, edges.right, edges.bottom, edges.left].map((value) => `${value}px`))
    } else {
      expect(frame.left).toBeGreaterThanOrEqual(content.left)
      expect(frame.right).toBeLessThanOrEqual(content.right)
      expect(await form.evaluate((node) => getComputedStyle(node).padding)).toBe('0px')
    }
    expect(
      await formEditor.evaluate((node: HTMLTextAreaElement) => ({
        identity: node.dataset.identity,
        focus: document.activeElement === node,
        start: node.selectionStart,
        end: node.selectionEnd,
        value: node.value
      }))
    ).toEqual({ identity: 'same', focus: true, start: 2, end: 6, value: 'Keep this draft' })
  }
  await setInsets({ top: 0, right: 0, bottom: 0, left: 0 })
  await checkShell({ top: 0, right: 0, bottom: 0, left: 0 })
  expect(await form.evaluate((node) => getComputedStyle(node).padding)).toBe('0px')
  await setInsets(insets)
  await page.screenshot({ path: testInfo.outputPath('root-and-form-insets.png') })
  await page.getByRole('button', { name: 'Close form' }).click()
  await checkShell()
  await expect(editor).toHaveValue('Keep this draft')
  // A keyboard-sized viewport, followed by recovery, keeps the shell inside its border box.
  for (const height of [360, 900]) {
    await page.setViewportSize({ width: 480, height })
    await expect.poll(async () => (await bounds(root)).height).toBe(height)
    await checkShell()
  }
  await setInsets({ top: 0, right: 0, bottom: 0, left: 0 })
  await checkShell({ top: 0, right: 0, bottom: 0, left: 0 })
})
