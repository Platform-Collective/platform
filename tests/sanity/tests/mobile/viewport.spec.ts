// SPDX-License-Identifier: EPL-2.0
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { buildHarnessBundle } from './harness-bundle'
import type { ViewportState } from '@hcengineering/ui/src/viewport'

interface SimulatedViewportWindow extends Window {
  setVisibleViewport: (height: number, top: number, left: number, scale: number) => void
}

async function state (page: Page): Promise<ViewportState> {
  return JSON.parse(await page.getByRole('status', { name: 'Viewport state' }).innerText())
}

test('viewport separates layout from visible height', async ({ page }, testInfo) => {
  // The harness runs entirely through intercepted requests, without an application backend.
  const bundle = await buildHarnessBundle()
  await page.route('http://viewport.test/**', async (route) => {
    const script = route.request().url().endsWith('/harness.js')
    await route.fulfill({
      contentType: script ? 'text/javascript' : 'text/html',
      body: script ? bundle : await readFile(path.join(__dirname, 'harness.html'), 'utf8')
    })
  })
  await page.addInitScript(() => {
    if (window.location.search === '?fallback') {
      Object.defineProperty(window, 'visualViewport', { value: null, configurable: true })
      return
    }
    // VisualViewport values here simulate keyboard and pinch geometry.
    class SimulatedViewport extends EventTarget {
      height = window.innerHeight
      offsetTop = 0
      offsetLeft = 0
      scale = 1
    }
    const visual = new SimulatedViewport()
    Object.defineProperty(window, 'visualViewport', { value: visual, configurable: true })
    ;(window as unknown as SimulatedViewportWindow).setVisibleViewport = (height, top, left, scale) => {
      Object.assign(visual, { height, offsetTop: top, offsetLeft: left, scale })
      visual.dispatchEvent(new Event('resize'))
      visual.dispatchEvent(new Event('scroll'))
    }
  })
  await page.goto('http://viewport.test/')
  const editor = page.getByRole('textbox', { name: 'Draft' })
  await expect(editor).toBeVisible()
  await testInfo.attach('viewport-ready', { body: JSON.stringify({ ready: true }), contentType: 'application/json' })
  await editor.fill('Draft preserved through viewport changes')
  await editor.evaluate((element: HTMLTextAreaElement) => {
    element.focus()
    element.setSelectionRange(6, 15)
    element.dataset.identity = 'original'
  })
  for (const width of [680, 681, 720, 721, 900, 901, 1024, 1025]) {
    await page.setViewportSize({ width, height: 800 })
    await expect.poll(async () => (await state(page)).layoutWidth).toBe(width)
    expect((await state(page)).compact).toBe(width <= 680)
  }
  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0 || matchMedia('(any-pointer: coarse)').matches)
  await page.setViewportSize({ width: 900, height: 800 })
  await expect.poll(async () => (await state(page)).layoutHeight).toBe(800)
  await page.setViewportSize({ width: 900, height: 400 })
  await expect.poll(async () => (await state(page)).layoutHeight).toBe(touch ? 800 : 400)
  await editor.evaluate((element: HTMLTextAreaElement) => {
    element.blur()
  })
  await page.setViewportSize({ width: 900, height: 500 })
  await expect.poll(async () => (await state(page)).layoutHeight).toBe(touch ? 800 : 500)
  await page.setViewportSize({ width: 900, height: 800 })
  await expect.poll(async () => (await state(page)).layoutHeight).toBe(800)
  await page.setViewportSize({ width: 900, height: 450 })
  await expect.poll(async () => (await state(page)).layoutHeight).toBe(450)
  await page.screenshot({ path: testInfo.outputPath('height-resize-after-blur.png') })
  await page.setViewportSize({ width: 1025, height: 800 })
  await expect.poll(async () => (await state(page)).layoutHeight).toBe(800)
  await editor.evaluate((element: HTMLTextAreaElement) => {
    element.focus()
    element.setSelectionRange(6, 15)
  })
  const layout = await state(page)
  await page.evaluate(() => {
    ;(window as unknown as SimulatedViewportWindow).setVisibleViewport(300, 40, 12, 2)
  })
  await expect.poll(async () => (await state(page)).visibleHeight).toBe(300)
  expect(await state(page)).toEqual({ ...layout, visibleHeight: 300, offsetTop: 40, offsetLeft: 12, scale: 2 })
  await page.setViewportSize({ width: 1025, height: 350 })
  await expect.poll(async () => (await state(page)).layoutHeight).toBe(touch ? 800 : 350)
  expect((await state(page)).compact).toBe(false)
  await page.screenshot({ path: testInfo.outputPath('simulated-keyboard.png') })
  for (const size of [
    { width: 480, height: 900 },
    { width: 900, height: 480 }
  ]) {
    await page.setViewportSize(size)
    await expect.poll(async () => (await state(page)).layoutWidth).toBe(size.width)
    expect((await state(page)).compact).toBe(size.width <= 680 || (touch && size.height <= 480))
  }
  await expect(editor).toHaveValue('Draft preserved through viewport changes')
  expect(
    await editor.evaluate((element: HTMLTextAreaElement) => ({
      identity: element.dataset.identity,
      focused: document.activeElement === element,
      start: element.selectionStart,
      end: element.selectionEnd
    }))
  ).toEqual({ identity: 'original', focused: true, start: 6, end: 15 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%'
  })
  await expect(editor).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('landscape-text-zoom.png') })
  await page.getByRole('button', { name: 'Stop observing' }).click()
  const stopped = await state(page)
  await page.evaluate(() => {
    ;(window as unknown as SimulatedViewportWindow).setVisibleViewport(200, 0, 0, 1)
  })
  await page.setViewportSize({ width: 600, height: 800 })
  expect(await state(page)).toEqual(stopped)
  await page.setViewportSize({ width: 681, height: 800 })
  await page.goto('http://viewport.test/?fallback')
  await expect.poll(async () => (await state(page)).layoutHeight).toBe(800)
  await editor.fill('Draft without VisualViewport')
  await page.setViewportSize({ width: 681, height: 300 })
  await expect.poll(async () => (await state(page)).visibleHeight).toBe(300)
  expect(await state(page)).toEqual({
    layoutWidth: 681,
    layoutHeight: touch ? 800 : 300,
    visibleHeight: 300,
    offsetTop: 0,
    offsetLeft: 0,
    scale: 1,
    compact: false
  })
  await expect(editor).toHaveValue('Draft without VisualViewport')
  await page.screenshot({ path: testInfo.outputPath('fallback-keyboard.png') })
})
