// SPDX-License-Identifier: EPL-2.0
import { expect, test } from '@playwright/test'
import type { JSHandle, Page } from '@playwright/test'
import { buildNavigationHarnessBundle } from './navigation-harness-bundle'

interface ShellHarnessControls {
  mountedClients: string[]
  configurationWidgets: () => string[]
  branch: () => void
  allowChild: boolean
  childCloseAttempts: number
  requestWidget: () => void
  overlay: () => string | undefined
  seedTarget: () => void
  confirmClient: () => void
  tabs: () => void
  menuOpened: boolean
  status: (
    event: string,
    status: { code: string, severity: number, message?: string, params?: Record<string, unknown> }
  ) => void
  openNavigator: () => Promise<void>
  endMeetingControl: () => void
  switchWorkspace: () => void
  seedMeeting: () => void
  meetingState: () => string | undefined
  configure: (enabled: boolean) => void
  addContext: (id: string) => void
  updateContext: (id: string) => void
  removeContext: (id: string) => void
}

async function mountShell (page: Page): Promise<void> {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('http://navigation.test/**', async (route) => {
    await route.fulfill({
      contentType: 'text/html',
      body: '<!DOCTYPE html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="app"></div>'
    })
  })
  await page.goto(
    'http://navigation.test/workbench/workspace/tracker/issue' +
      (test.info().titlePath.includes('communication') ? '?communication' : '')
  )
  await page.addScriptTag({ content: await buildNavigationHarnessBundle(true) })
  await expect(page.getByRole('article', { name: 'Content', exact: true })).toBeVisible()
  await test.info().attach('shell-ready', { body: 'Shell mounted with controlled services', contentType: 'text/plain' })
  await expect(page.getByRole('navigation', { name: 'Navigation', exact: true })).toBeVisible()
}

test('compact chrome stays hidden through scroll-end changes and returns on reversal', async ({ page }) => {
  await mountShell(page)
  const list = page.getByRole('article', { name: 'Content', exact: true })
  const navigation = page.getByRole('navigation', { name: 'Navigation', exact: true })
  await list.evaluate((element) => {
    element.style.cssText = 'height: 300px; overflow-y: auto; overflow-anchor: none;'
    const items = document.createElement('div')
    items.style.height = '1500px'
    items.dataset.id = 'scroll-items'
    element.append(items)
  })
  const items = page.getByTestId('scroll-items')

  await list.hover()
  await page.mouse.wheel(0, 900)
  await expect.poll(async () => await list.evaluate((element) => element.scrollTop)).toBeGreaterThan(800)
  await page.mouse.wheel(0, 500)
  await expect(navigation).toHaveCount(0)

  await items.evaluate((element) => {
    element.style.height = '1800px'
  })
  await list.evaluate((element) => {
    element.scrollTop = element.scrollHeight
  })
  await expect
    .poll(async () => await list.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop))
    .toBeLessThan(2)
  await expect(navigation).toHaveCount(0)

  const beforeClamp = await list.evaluate((element) => element.scrollTop)
  await items.evaluate((element) => {
    element.style.height = '1200px'
  })
  await expect.poll(async () => await list.evaluate((element) => element.scrollTop)).toBeLessThan(beforeClamp - 24)
  await expect(navigation).toHaveCount(0)
  await list.hover()
  await page.mouse.wheel(0, -150)
  await expect(navigation).toBeVisible()

  await page.setViewportSize({ width: 1440, height: 900 })
  const shell = page.locator('.workbench-container:not(.inner)')
  await expect(shell).not.toHaveClass(/compact-shell/)
  await list.hover()
  const beforeDesktopScroll = await list.evaluate((element) => element.scrollTop)
  await page.mouse.wheel(0, -300)
  await expect.poll(async () => await list.evaluate((element) => element.scrollTop)).toBeLessThan(beforeDesktopScroll)
  await expect(shell).not.toHaveClass(/chrome-hidden/)
})

for (const variant of ['legacy', 'communication']) {
  test.describe(variant, () => {
    test('compact shell gives content its full width', async ({ page }) => {
      await mountShell(page)
      const navigation = page.getByRole('navigation', { name: 'Navigation', exact: true })
      await expect(navigation).toBeVisible()
      await expect(navigation.locator('a, button')).toHaveCount(4)
      for (const target of await navigation.locator('a, button').all()) {
        const box = await target.boundingBox()
        expect(box?.width).toBeGreaterThanOrEqual(44)
        expect(box?.height).toBeGreaterThanOrEqual(44)
        expect((await target.innerText()).trim()).not.toBe('')
      }
      await expect(navigation.getByRole('link', { name: 'Issues', exact: true })).toHaveAttribute(
        'aria-current',
        'page'
      )
      const content = await page.getByTestId('contentPanel').boundingBox()
      expect(content?.x).toBe(0)
      expect(content?.width).toBe(390)
      expect((content?.y ?? 0) + (content?.height ?? 0)).toBeLessThanOrEqual((await navigation.boundingBox())?.y ?? 0)
      await expect(page.locator('#sidebar')).toHaveCount(0)
      await expect(navigation.locator('.badge')).toHaveText(variant === 'communication' ? '5' : '3')
      for (const kind of ['document', 'chat']) {
        await page.getByRole('button', { name: `Open ${kind} panel`, exact: true }).click()
        const panel = page.locator('.panel-instance')
        await expect(panel).toBeVisible()
        const bounds = await panel.boundingBox()
        expect(bounds?.x).toBe(0)
        expect(bounds?.width).toBe(390)
        expect((bounds?.y ?? 0) + (bounds?.height ?? 0)).toBeLessThanOrEqual((await navigation.boundingBox())?.y ?? 0)
        await page.keyboard.press('Escape')
        await expect(panel).toHaveCount(0)
      }
      await navigation.getByRole('button', { name: 'More', exact: true }).click()
      const more = page.getByRole('dialog', { name: 'More', exact: true })
      await expect(more).toBeVisible()
      await expect(more.getByRole('button', { name: 'Restricted', exact: true })).toHaveCount(0)
      for (const label of ['documents', 'chat']) {
        await expect(more.getByRole('link', { name: label, exact: true })).toBeVisible()
      }
      for (const label of ['disabled', 'hidden', 'excluded']) {
        await expect(more.getByRole('link', { name: label, exact: true })).toHaveCount(0)
      }
      await expect(more.getByRole('button', { name: 'Calendar', exact: true })).toBeVisible()
      await expect(more.getByRole('button', { name: 'Office', exact: true })).toBeVisible()
      for (const name of ['Meetings', 'Account', 'Tabs', 'Help & Support']) {
        await expect(more.getByRole('button', { name, exact: true })).toBeVisible()
      }
      await more.getByRole('button', { name: 'Calendar', exact: true }).click()
      await expect(more).toHaveCount(0)
      const widget = page.getByRole('dialog', { name: 'Widget', exact: true })
      await expect(widget).toBeVisible()
      const sidebar = await widget.locator('#sidebar').boundingBox()
      expect(sidebar?.width).toBeGreaterThan(300)
      await page.goBack()
      await expect(page.locator('.adaptive-overlay')).toHaveCount(0)
      await expect(navigation.getByRole('button', { name: 'More', exact: true })).toBeFocused()
      await page.getByRole('textbox', { name: 'Draft' }).fill('Keep this draft')
      await expect(navigation).toHaveCount(0)
      await page.getByRole('heading', { name: 'Issue', exact: true }).click()
      await expect(navigation).toBeVisible()
      await expect(page.getByRole('textbox', { name: 'Draft' })).toHaveValue('Keep this draft')
      await page.addStyleTag({ content: 'html { font-size: 200%; }' })
      await navigation.getByRole('button', { name: 'More', exact: true }).click()
      await expect(more).toBeVisible()
      expect(await more.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
      await page.screenshot({ path: test.info().outputPath('compact-shell.png') })
    })

    test('compact top bar uses one row', async ({ page }) => {
      await mountShell(page)
      const header = page.getByRole('banner')
      await expect(header).toHaveCount(1)
      const box = await header.boundingBox()
      expect(box?.height).toBeGreaterThanOrEqual(44)
      expect(box?.height).toBeLessThanOrEqual(60)
      await expect(header.getByRole('button', { name: 'Show menu', exact: true })).toBeVisible()
      await expect(header.getByRole('button', { name: 'Search', exact: true })).toBeVisible()
      await expect(header).toContainText('tracker')
      await expect(page.locator('.antiStatusBar')).toBeHidden()
      for (const width of [681, 720, 721, 900, 901, 1024, 1025]) {
        await page.setViewportSize({ width, height: 850 })
        await expect(page.getByRole('navigation', { name: 'Navigation', exact: true })).toHaveCount(0)
        await expect(page.locator('.antiStatusBar')).toBeVisible()
        await expect(page.locator('#sidebar')).toBeVisible()
        await expect(page.getByRole('textbox', { name: 'Draft' })).toBeVisible()
      }
      await page.setViewportSize({ width: 844, height: 390 })
      const touch = test.info().project.use.hasTouch === true
      await expect(page.getByRole('navigation', { name: 'Navigation', exact: true })).toHaveCount(touch ? 1 : 0)
      await page.setViewportSize({ width: 390, height: 844 })
      await expect(header).toBeVisible()
      await expect(page.locator('#sidebar')).toHaveCount(0)
    })
  })
}

test('more follows widget context and preferences', async ({ page }) => {
  await mountShell(page)
  const moreButton = page.getByRole('button', { name: 'More', exact: true })
  const more = page.getByRole('dialog', { name: 'More', exact: true })
  const widget = page.getByRole('dialog', { name: 'Widget', exact: true })
  await moreButton.click()
  for (const name of ['files', 'chat', 'settings', 'Restricted', 'Optional']) {
    await expect(more.getByRole('button', { name, exact: true })).toHaveCount(0)
  }
  await page.evaluate(() => {
    ;(window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.configure(true)
  })
  await expect(more.getByRole('button', { name: 'Optional', exact: true })).toBeVisible()
  await page.evaluate(() => {
    ;(window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.configure(false)
  })
  await expect(more.getByRole('button', { name: 'Optional', exact: true })).toHaveCount(0)

  for (const name of ['files', 'chat', 'settings']) {
    await page.evaluate((id) => {
      ;(window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.addContext(id)
    }, name)
    await expect(more.getByRole('button', { name, exact: true })).toBeVisible()
    await page.evaluate((id) => {
      ;(window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.updateContext(id)
    }, name)
    for (let reopen = 0; reopen < 2; reopen++) {
      await more.getByRole('button', { name, exact: true }).click()
      await expect(more).toHaveCount(0)
      await expect(widget).toBeVisible()
      const context = widget.getByRole('status', { name: 'Widget context' })
      await expect(context).toContainText('"value":"updated"')
      if (name !== 'settings') {
        await expect(context).toContainText(`"tab":"${name}-second"`)
        await expect(context).toContainText(`${name}-first`)
      }
      await page.goBack()
      await expect(widget).toHaveCount(0)
      await moreButton.click()
      await expect(more.getByRole('button', { name, exact: true })).toBeVisible()
    }
    if (name === 'settings') {
      await page.evaluate((id) => {
        ;(window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.removeContext(id)
      }, name)
    } else {
      await more.getByRole('button', { name, exact: true }).click()
      await widget.getByRole('button', { name: `Close ${name}-first`, exact: true }).click()
      await expect(widget).toBeVisible()
      await widget.getByRole('button', { name: `Close ${name}-second`, exact: true }).click()
      await expect(widget).toHaveCount(0)
      await moreButton.click()
    }
    await expect(more.getByRole('button', { name, exact: true })).toHaveCount(0)
  }
})

for (const kind of ['document', 'chat']) {
  test(`${kind} panel preserves its editor through layout changes`, async ({ page }) => {
    await mountShell(page)
    await page.setViewportSize({ width: 681, height: 850 })
    await page.getByRole('button', { name: `Open ${kind} panel`, exact: true }).click()
    const panel = page.locator('.panel-instance')
    const editor = panel.getByRole('textbox', { name: kind === 'document' ? 'Document text' : 'Message', exact: true })
    await panel
      .getByRole('button', { name: kind === 'document' ? 'Revise document' : 'Reply to message', exact: true })
      .click()
    await editor.fill('Keep this editor draft')
    const original = await editor.evaluateHandle((element) => element)
    const title = panel.getByRole('textbox', { name: 'Panel title', exact: true })
    await title.fill('Keep this title')
    const originalTitle = await title.evaluateHandle((element) => element)
    await editor.focus()
    await editor.evaluate((element: HTMLTextAreaElement) => {
      element.setSelectionRange(5, 9, 'backward')
    })
    for (const width of [680, 681, 720, 721, 900, 901, 1024, 1025, 680, 390, 680, 681]) {
      await page.setViewportSize({ width, height: 850 })
      await expect(panel.locator('.popupPanel-body')).toHaveClass(width <= 680 ? /mobile/ : /main/)
      await expect(editor).toBeFocused()
      await expect(editor).toHaveValue('Keep this editor draft')
      expect(await editor.evaluate((element, previous) => element === previous, original)).toBe(true)
      expect(await title.evaluate((element, previous) => element === previous, originalTitle)).toBe(true)
      await expect(title).toHaveValue('Keep this title')
      expect(
        await editor.evaluate((element: HTMLTextAreaElement) => [
          element.selectionStart,
          element.selectionEnd,
          element.selectionDirection
        ])
      ).toEqual([5, 9, 'backward'])
      if (kind === 'document') await expect(panel.getByRole('status', { name: 'Local revisions' })).toHaveText('1')
      else await expect(panel.getByText('Replying to message', { exact: true })).toBeVisible()
    }
    await title.focus()
    await title.evaluate((element: HTMLInputElement) => {
      element.setSelectionRange(2, 6)
    })
    for (const width of [680, 681]) {
      await page.setViewportSize({ width, height: 850 })
      await expect(title).toBeFocused()
      expect(
        await title.evaluate((element: HTMLInputElement) => [element.selectionStart, element.selectionEnd])
      ).toEqual([2, 6])
    }
    await editor.focus()
    await page.keyboard.insertText('saved')
    await expect(editor).toHaveValue('Keep saved editor draft')
    await page.setViewportSize({ width: 390, height: 850 })
    await panel.getByText(`End of ${kind}`, { exact: true }).scrollIntoViewIfNeeded()
    await expect(panel.getByText(`End of ${kind}`, { exact: true })).toBeInViewport()
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await page.getByRole('button', { name: `Open ${kind} panel`, exact: true }).click()
    await expect(editor).toHaveValue('')
    await original.dispose()
    await originalTitle.dispose()
  })
}

test('meeting control survives shell presentation transitions', async ({ page }) => {
  await mountShell(page)
  const controls = (): Promise<string | undefined> =>
    page.evaluate(() =>
      (window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.meetingState()
    )
  await page.evaluate(() => {
    ;(window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.seedMeeting()
  })
  const initial = await controls()
  expect(initial).toContain('Meeting draft')
  const moreButton = page.getByRole('button', { name: 'More', exact: true })
  const more = page.getByRole('dialog', { name: 'More', exact: true })
  const widget = page.getByRole('dialog', { name: 'Widget', exact: true })
  const assertMeeting = async (): Promise<void> => {
    expect(await controls()).toBe(initial)
  }
  let originalControl: JSHandle<SVGElement | HTMLElement> | undefined
  for (const close of ['escape', 'back', 'navigator', 'application', 'widget', 'resize']) {
    await moreButton.click()
    await expect(more.getByRole('button', { name: 'Meetings', exact: true })).toBeVisible()
    const control = more.getByRole('button', { name: 'Meetings', exact: true })
    await expect(page.getByRole('button', { name: 'Meetings', exact: true, includeHidden: true })).toHaveCount(1)
    if (originalControl === undefined) originalControl = await control.evaluateHandle((element) => element)
    else expect(await control.evaluate((element, previous) => element === previous, originalControl)).toBe(true)
    await assertMeeting()
    if (close === 'escape') await page.keyboard.press('Escape')
    if (close === 'back') await page.goBack()
    if (close === 'navigator') {
      await page.evaluate(async () => {
        await (window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.openNavigator()
      })
      await expect(more).toHaveCount(0)
      await page.keyboard.press('Escape')
    }
    if (close === 'application') await more.getByRole('link', { name: 'documents', exact: true }).click()
    if (close === 'widget') {
      await more.getByRole('button', { name: 'Meeting', exact: true }).click()
      await expect(more).toHaveCount(0)
      await expect(widget).toBeVisible()
      await expect(widget.getByRole('status', { name: 'Widget context' })).toContainText('Meeting draft')
      await page.goBack()
      await expect(widget).toHaveCount(0)
    }
    if (close === 'resize') {
      await page.setViewportSize({ width: 1025, height: 850 })
      await expect(more).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Meetings', exact: true })).toBeVisible()
      await assertMeeting()
      await page.setViewportSize({ width: 390, height: 844 })
    }
    await expect(more).toHaveCount(0)
    await assertMeeting()
  }
  for (const width of [681, 680, 1025, 390]) {
    await page.setViewportSize({ width, height: 850 })
    await assertMeeting()
  }
  await moreButton.click()
  await expect(more.getByRole('button', { name: 'Meetings', exact: true })).toBeVisible()
  await page.evaluate(() => {
    ;(window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.removeContext('meeting')
  })
  await expect(more.getByRole('button', { name: 'Meeting', exact: true })).toHaveCount(0)
  await originalControl?.dispose()
})

for (const end of ['extension', 'workspace']) {
  test(`meeting control cleans up on ${end} change`, async ({ page }) => {
    await mountShell(page)
    await page.evaluate(() => {
      ;(window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.seedMeeting()
    })
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Meetings', exact: true })).toBeVisible()
    await page.evaluate((kind) => {
      const controls = (window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness
      if (kind === 'extension') controls.endMeetingControl()
      else controls.switchWorkspace()
    }, end)
    await expect
      .poll(
        async () =>
          await page.evaluate(() =>
            (window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.meetingState()
          )
      )
      .toBeUndefined()
  })
}

test('workspace replacement preserves target context and waits for its client', async ({ page }) => {
  await mountShell(page)
  await page.evaluate(() => {
    const h = (window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness
    h.seedMeeting()
    h.seedTarget()
    h.switchWorkspace()
  })
  await expect(page.getByRole('button', { name: 'Meetings', exact: true })).toHaveCount(0)
  expect(
    await page.evaluate(
      () => (window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.mountedClients
    )
  ).toEqual(['A'])
  expect(
    await page.evaluate(
      () =>
        JSON.parse(localStorage.getItem('workbench.another-workspace.account.sidebar.state.') ?? '{}').widgetsState
          .meeting?.data?.draft
    )
  ).toBe('Target draft')
  await page.evaluate(() => {
    ;(window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.confirmClient()
  })
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Meetings', exact: true })).toBeVisible()
  expect(
    await page.evaluate(
      () => (window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.mountedClients
    )
  ).toEqual(['A', 'B'])
})

for (const entry of ['bottom bar', 'inbox header', 'notifications header']) {
  test(`layout exit closes the complete More branch and retains refused content from ${entry}`, async ({ page }) => {
    await mountShell(page)
    if (entry !== 'bottom bar') {
      await page
        .getByRole('article', { name: 'Content', exact: true })
        .getByRole('button', { name: entry === 'inbox header' ? 'Inbox' : 'Notifications', exact: true })
        .click()
    }
    const entryRegion =
      entry === 'bottom bar'
        ? page.getByRole('navigation', { name: 'Navigation', exact: true })
        : page.getByRole('banner')
    const moreButton = entryRegion.getByRole('button', { name: 'More', exact: true })
    const url = page.url()
    await moreButton.click()
    await expect(page.getByRole('dialog', { name: 'More', exact: true })).toBeVisible()
    expect(await page.evaluate(() => history.state.hulyOverlay)).toBeDefined()
    await page.setViewportSize({ width: 1025, height: 850 })
    await expect(page.locator('.adaptive-overlay')).toHaveCount(0)
    await expect.poll(async () => await page.evaluate(() => history.state.hulyOverlay)).toBeUndefined()
    await expect(page).toHaveURL(url)
    await page.setViewportSize({ width: 390, height: 844 })
    await moreButton.click()
    await page.evaluate(() => {
      ;(window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.branch()
    })
    await expect(page.getByRole('dialog', { name: 'Guarded child', exact: true })).toBeVisible()
    await page.setViewportSize({ width: 1025, height: 850 })
    await expect
      .poll(
        async () =>
          await page.evaluate(
            () =>
              (window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.childCloseAttempts
          )
      )
      .toBeGreaterThan(0)
    await expect(page.getByRole('dialog', { name: 'More', exact: true })).toBeVisible()
    await expect(page.getByRole('dialog', { name: 'Guarded child', exact: true })).toBeVisible()

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.locator('.workbench-container.compact-shell')).toBeVisible()
    await page.evaluate(() => {
      ;(window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.allowChild = true
    })
    await page.setViewportSize({ width: 1025, height: 850 })
    await expect(page.locator('.adaptive-overlay')).toHaveCount(0)
    await expect
      .poll(
        async () =>
          await page.evaluate(() =>
            (window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.overlay()
          )
      )
      .toBeUndefined()
    expect(await page.evaluate(() => history.state.hulyOverlay)).toBeUndefined()
    await expect(page).toHaveURL(url)
  })
}

test('a refused widget request can be retried after its child guard accepts', async ({ page }) => {
  await mountShell(page)
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.evaluate(() => {
    const h = (window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness
    h.branch()
  })
  await expect(page.getByRole('dialog', { name: 'Guarded child', exact: true })).toBeVisible()
  await page.evaluate(() => {
    ;(window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.requestWidget()
  })
  await expect(page.getByRole('dialog', { name: 'More', exact: true })).toBeVisible()
  await page.evaluate(() => {
    const h = (window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness
    h.allowChild = true
    h.requestWidget()
  })
  await expect(page.getByRole('dialog', { name: 'Widget', exact: true })).toBeVisible()
})

test('More exposes configuration for permitted disabled widgets', async ({ page }) => {
  await mountShell(page)
  await page.getByRole('button', { name: 'More', exact: true }).click()
  const configure = page.getByRole('button', { name: 'ConfigureWidgets', exact: true })
  await expect(configure).toBeVisible()
  await configure.click()
  const widgets = await page.evaluate(() =>
    (window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.configurationWidgets()
  )
  expect(widgets).toContain('optional')
  expect(widgets).not.toContain('restricted')
})

test('mobile tab list includes the active tab and its actions', async ({ page }) => {
  await mountShell(page)
  await page.evaluate(() => {
    ;(window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.tabs()
  })
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: 'Tabs', exact: true }).click()
  await expect(page.locator('.selectPopup')).toContainText('issue')
  await expect(page.locator('.selectPopup .active')).toBeVisible()
})

test('tab selection and actions have keyboard and touch targets', async ({ page }) => {
  await mountShell(page)
  await page.evaluate(() => {
    ;(window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.tabs()
  })
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: 'Tabs', exact: true }).click()
  const other = page.locator('.selectPopup').getByRole('button', { name: 'other', exact: true })
  await expect(other).toBeVisible()
  await other.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/tracker\/other$/)
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: 'Tabs', exact: true }).click()
  await expect(page.locator('.selectPopup').getByRole('button', { name: 'other', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  for (const button of await page.locator('.selectPopup .container button').all()) {
    const bounds = await button.boundingBox()
    expect(bounds?.width).toBeGreaterThanOrEqual(44)
    expect(bounds?.height).toBeGreaterThanOrEqual(44)
  }
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.evaluate(() => {
    ;(window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness.addContext('files')
  })
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: 'files', exact: true }).click()
  const widget = page.getByRole('dialog', { name: 'Widget', exact: true })
  const first = widget.getByRole('button', { name: 'First', exact: true })
  await first.focus()
  await page.keyboard.press('Space')
  await expect(first).toHaveAttribute('aria-pressed', 'true')
  expect(
    await first.evaluate((element) => {
      const button = element.getBoundingClientRect()
      const container = element.closest('.tabs')?.getBoundingClientRect()
      return container !== undefined && button.left >= container.left && button.right <= container.right
    })
  ).toBe(true)
  for (const button of await widget.locator('.container button').all()) {
    const bounds = await button.boundingBox()
    expect(bounds?.width).toBeGreaterThanOrEqual(44)
    expect(bounds?.height).toBeGreaterThanOrEqual(44)
  }
})

test('compact shell keeps account errors and maintenance visible', async ({ page }) => {
  await mountShell(page)
  await page.evaluate(() => {
    const h = (window as unknown as { navigationHarness: ShellHarnessControls }).navigationHarness
    h.status('event', { code: 'readonly', severity: 2, message: 'Read only account' })
    h.status('event', { code: 'maintenance', severity: 2, params: { time: 5, message: 'Scheduled maintenance' } })
  })
  await expect(page.getByText('Scheduled maintenance', { exact: true })).toBeVisible()
  await expect(page.getByText('Read only account', { exact: true })).toBeVisible()
})
