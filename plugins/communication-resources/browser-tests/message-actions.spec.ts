// SPDX-License-Identifier: EPL-2.0

import { expect, test, type Locator, type Page } from '@playwright/test'

const bundle = process.env.MESSAGE_ACTIONS_BROWSER_BUNDLE

interface MessageActionsFixture {
  editFirst: () => void
}

async function openWithKeyboard (trigger: Locator, page: Page, key: 'Enter' | 'Space'): Promise<void> {
  await trigger.focus()
  await page.keyboard.press(key)
  await expect(page.locator('.popup .antiPopup')).toBeVisible()
  await expect(page.locator('.popup .ap-menuItem').first()).toBeFocused()
}

test.beforeEach(async ({ page }) => {
  if (bundle === undefined) throw new Error('Missing browser fixture bundle')
  await page.route('http://message-actions.test/', async (route) => {
    await route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><head><style>
        html { font-size: 16px; }
        body { margin: 0; width: 100%; }
        #messages { width: 100%; }
        .message-test-content { white-space: normal; }
      </style></head><body>
        <button id="workflow">New workflow</button>
        <main id="messages"></main><div id="popups"></div>
      </body></html>`
    })
  })
  await page.goto('http://message-actions.test/')
  await page.evaluate(() => {
    localStorage.setItem('#platform.testing.enabled', 'true')
  })
  await page.addScriptTag({ path: bundle })
  await expect(page.locator('.message')).toHaveCount(3)
})

for (const key of ['Enter', 'Space'] as const) {
  test(`touch actions open at the trigger with ${key} and Escape restores focus`, async ({ page }, info) => {
    test.skip(info.project.name !== 'touch')
    const row = page.locator('#first')
    const trigger = row.locator('.message__touch-menu button')
    const panel = row.locator('.message__actions')
    await expect(trigger).toBeVisible()
    await expect(trigger).toHaveAttribute('aria-label', 'More actions')

    await openWithKeyboard(trigger, page, key)
    const triggerBox = await trigger.boundingBox()
    const popupBox = await page.locator('.popup').boundingBox()
    expect(triggerBox).not.toBeNull()
    expect(popupBox).not.toBeNull()
    expect(popupBox?.y).toBeGreaterThanOrEqual((triggerBox?.y ?? 0) + (triggerBox?.height ?? 0))
    await expect(row).toHaveClass(/active/)
    await expect(panel).toBeHidden()
    await expect(panel).not.toHaveClass(/opened/)

    await page.keyboard.press('Escape')
    await expect(page.locator('.popup')).toHaveCount(0)
    await expect(row).not.toHaveClass(/active/)
    await expect(trigger).toBeFocused()
  })
}

test('touch menu does not steal focus from a new workflow', async ({ page }, info) => {
  test.skip(info.project.name !== 'touch')
  const trigger = page.locator('#first .message__touch-menu button')
  const workflow = page.locator('#workflow')
  await openWithKeyboard(trigger, page, 'Enter')
  await workflow.focus()
  await page.keyboard.press('Escape')
  await expect(page.locator('.popup')).toHaveCount(0)
  await expect(workflow).toBeFocused()
})

test('no-hover taps and synthesized hover never reveal the desktop bar over content', async ({ page }, info) => {
  test.skip(info.project.name !== 'touch')
  expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true)
  const firstContent = page.locator('#first .message-test-content')
  const secondRow = page.locator('#second')
  const secondPanel = secondRow.locator('.message__actions')

  await secondRow.hover()
  await openWithKeyboard(secondRow.locator('.message__touch-menu button'), page, 'Enter')

  const hitTest = await firstContent.evaluate((content) => {
    const contentRect = content.getBoundingClientRect()
    const panelRect = document.querySelector('#second .message__actions')?.getBoundingClientRect()
    if (panelRect === undefined) throw new Error('Missing desktop action panel')
    const left = Math.max(contentRect.left, panelRect.left)
    const right = Math.min(contentRect.right, panelRect.right)
    const top = Math.max(contentRect.top, panelRect.top)
    const bottom = Math.min(contentRect.bottom, panelRect.bottom)
    if (left >= right || top >= bottom) return { intersects: false, contentReceivesHit: false }
    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
    return {
      intersects: true,
      contentReceivesHit: hit === content || (hit != null && content.contains(hit))
    }
  })
  expect(hitTest.intersects).toBe(true)
  expect(hitTest.contentReceivesHit).toBe(true)
  await expect(secondPanel).toBeHidden()
})

test('touch gutter is limited to rows with a trigger and is removed while editing', async ({ page }, info) => {
  test.skip(info.project.name !== 'touch')
  await expect(page.locator('#first')).toHaveCSS('padding-right', '56px')
  await expect(page.locator('#readonly')).toHaveCSS('padding-right', '16px')
  await expect(page.locator('#readonly .message__touch-menu')).toHaveCount(0)

  await page.evaluate(() => {
    ;(window as Window & { messageActionsFixture: MessageActionsFixture }).messageActionsFixture.editFirst()
  })
  await expect(page.locator('#first .message__touch-menu')).toHaveCount(0)
  await expect(page.locator('#first')).toHaveCSS('padding-right', '16px')
})

test('desktop hover and right-click retain the original floating actions behavior', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop')
  expect(await page.evaluate(() => matchMedia('(hover: hover)').matches)).toBe(true)
  const row = page.locator('#first')
  const panel = row.locator('.message__actions')
  const workflow = page.locator('#workflow')
  await expect(row.locator('.message__touch-menu')).toBeHidden()
  await expect(row).toHaveCSS('padding-right', '16px')

  await row.hover()
  await expect(panel).toBeVisible()
  await workflow.hover()
  await expect(panel).toBeHidden()

  await row.click({ button: 'right', position: { x: 4, y: 4 } })
  await expect(page.locator('.popup .antiPopup')).toBeVisible()
  await expect(row).toHaveClass(/active/)
  await expect(panel).toHaveClass(/opened/)
  await expect(panel).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.popup')).toHaveCount(0)
  await expect(row).not.toHaveClass(/active/)
  await expect(panel).not.toHaveClass(/opened/)
  await workflow.hover()
  await expect(panel).toBeHidden()
})
