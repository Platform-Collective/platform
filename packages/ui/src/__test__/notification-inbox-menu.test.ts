/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'

import type { ComponentConstructor } from './svelte-component'
import { createInboxRuntime, mountPopup, pressEnter, pressKey, cleanup } from './menu-test-helpers'

interface MenuFixture {
  button: HTMLButtonElement
  archiveAll: jest.Mock
  readAll: jest.Mock
  unreadAll: jest.Mock
  settle: () => Promise<void>
}

const ui = resolve(__dirname, '..')
const components = resolve(ui, 'components')
const notification = resolve(__dirname, '../../../../plugins/notification-resources/src')
const moreActions = 'ui:string:MoreActions'
const strings = {
  MarkReadAll: 'notification:string:MarkReadAll',
  MarkUnreadAll: 'notification:string:MarkUnreadAll',
  ArchiveAll: 'notification:string:ArchiveAll'
}
const entries = Object.values(strings)

function menuRows (): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('.hulyPopup-row'))
}

function menuEntries (): Array<string | null> {
  return Array.from(document.querySelectorAll('.hulyPopup-row__label')).map((entry) => entry.textContent)
}

/** Runs the real Inbox menu with its real button and popup portal; only services are substitutes. */
const mountInboxMenu = async (): Promise<MenuFixture> => {
  const { runtime, services, empty } = createInboxRuntime(moreActions, moreActions)
  const archiveAll = jest.fn()
  const readAll = jest.fn()
  const unreadAll = jest.fn()
  runtime.modules.set('@hcengineering/view', {
    default: { icon: { Eye: empty, EyeCrossed: empty, CheckCircle: empty }, string: { MoreActions: moreActions } }
  })
  runtime.modules.set('@hcengineering/ui', {
    default: { string: { MoreActions: moreActions } },
    ButtonMenu: runtime.load(resolve(components, 'ButtonMenu.svelte')).default,
    IconMoreV: runtime.load(resolve(components, 'icons/MoreV.svelte')).default
  })
  runtime.modules.set(resolve(notification, 'plugin'), { default: { string: strings } })
  runtime.modules.set(resolve(notification, 'utils'), { archiveAll, readAll, unreadAll })
  Object.assign(services, runtime.load(resolve(ui, 'popups.ts')), runtime.load(resolve(ui, 'tooltips.ts')))

  mountPopup(runtime)

  const target = document.createElement('div')
  document.body.append(target)
  const component = resolve(notification, 'components/inbox/InboxMenuButton.svelte')
  const InboxMenuButton = runtime.load(component).default as ComponentConstructor
  cleanup.push(new InboxMenuButton({ target }))

  await runtime.tick()
  const button = target.querySelector('button')
  if (button === null) {
    throw new Error('The Inbox menu did not render its button')
  }
  return { button, archiveAll, readAll, unreadAll, settle: runtime.tick }
}

afterEach(() => {
  for (const component of cleanup.splice(0).reverse()) component.$destroy()
  document.body.replaceChildren()
})

test('gives the icon-only Inbox menu an accessible name', async () => {
  const { button } = await mountInboxMenu()

  expect(button.textContent?.trim()).toBe('')
  expect(button.getAttribute('aria-label')).toBe(moreActions)
})

test('opens the Inbox menu, runs an entry and dismisses it with Escape', async () => {
  const { button, archiveAll, readAll, unreadAll, settle } = await mountInboxMenu()

  button.focus()
  expect(document.activeElement).toBe(button)
  pressEnter(button)
  await settle()
  expect(menuEntries()).toEqual(entries)

  // The popup does not take the focus by itself, so the row is focused directly.
  const row = menuRows()[1]
  row.focus()
  pressEnter(row)
  await settle()
  expect(menuEntries()).toEqual([])
  expect(unreadAll).toHaveBeenCalledTimes(1)
  expect(readAll).not.toHaveBeenCalled()
  expect(archiveAll).not.toHaveBeenCalled()

  button.focus()
  pressEnter(button)
  await settle()
  expect(menuEntries()).toEqual(entries)
  pressKey('Escape')
  await settle()
  expect(menuEntries()).toEqual([])
  expect(unreadAll).toHaveBeenCalledTimes(1)
  expect(readAll).not.toHaveBeenCalled()
  expect(archiveAll).not.toHaveBeenCalled()
})
