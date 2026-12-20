/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'

interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
  tick: () => Promise<void>
}

interface MountedComponent {
  $destroy: () => void
}

type ComponentConstructor = new (options: { target: HTMLElement }) => MountedComponent

interface MenuFixture {
  button: HTMLButtonElement
  archiveAll: jest.Mock
  readAll: jest.Mock
  unreadAll: jest.Mock
  settle: () => Promise<void>
}

const { componentRuntime } = jest.requireActual<{ componentRuntime: () => ComponentRuntime }>(
  './svelte-component'
)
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

let destroyPopup: (() => void) | undefined
let destroyMenu: (() => void) | undefined

/** jsdom leaves the default action of a key to the test, so the click of Enter follows the key itself. */
function pressEnter (element: HTMLElement): void {
  const dispatched = element.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true })
  )
  if (dispatched) element.click()
}

/** Sends a key to the control that has the focus. */
function pressKey (key: 'Escape'): void {
  const element = document.activeElement
  if (!(element instanceof HTMLElement)) {
    throw new Error('No control has the focus')
  }
  element.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }))
}

function menuRows (): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('.hulyPopup-row'))
}

function menuEntries (): Array<string | null> {
  return Array.from(document.querySelectorAll('.hulyPopup-row__label')).map((entry) => entry.textContent)
}

/** Runs the real Inbox menu with its real button and popup portal; only services are substitutes. */
const mountInboxMenu = async (): Promise<MenuFixture> => {
  const runtime = componentRuntime()
  const store = runtime.evaluate("export { writable } from 'svelte/store'", resolve(__dirname, 'test-menu-store.ts'))
  const { writable } = store as { writable: <T>(value: T) => unknown }
  const empty = runtime.evaluate('', resolve(__dirname, 'test-empty-icon.svelte')).default
  const archiveAll = jest.fn()
  const readAll = jest.fn()
  const unreadAll = jest.fn()
  const services: Record<string, unknown> = {
    checkAdaptiveMatching: () => false,
    deviceOptionsStore: writable({ size: 'lg' }),
    resizeObserver: () => ({}),
    testing: false
  }
  // Services are registered first; the real menu button, its popup and its tooltips join them once they are loaded.
  runtime.modules.set(ui, services)
  runtime.modules.set(resolve(ui, 'index'), services)
  runtime.modules.set(resolve(ui, 'types'), {})
  runtime.modules.set(resolve(ui, 'plugin'), { default: { string: { MoreActions: moreActions } } })
  runtime.modules.set(resolve(ui, 'utils'), {
    capitalizeFirstLetter: (value: string) => value,
    formatKey: (key: string) => [key]
  })
  runtime.modules.set('fast-equals', {
    deepEqual: (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right)
  })
  runtime.modules.set(
    resolve(components, 'Scroller.svelte'),
    runtime.evaluate('<slot />', resolve(ui, 'test-scroller.svelte'))
  )
  runtime.modules.set('@hcengineering/platform', {
    getMetadata: () => undefined,
    translateCB: (label: string, _params: unknown, _language: string | undefined, resolve: (value: string) => void) => {
      resolve(label)
    }
  })
  runtime.modules.set('@hcengineering/theme', { themeStore: writable({ language: 'en' }) })
  runtime.modules.set('@hcengineering/analytics', { Analytics: { handleError: () => {} } })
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

  const Popup = runtime.load(resolve(components, 'Popup.svelte')).default as ComponentConstructor
  const popup = new Popup({ target: document.body })
  destroyPopup = () => {
    popup.$destroy()
  }

  const target = document.createElement('div')
  document.body.append(target)
  const InboxMenuButton = runtime.load(resolve(notification, 'components/inbox/InboxMenuButton.svelte')).default as ComponentConstructor
  const menu = new InboxMenuButton({ target })
  destroyMenu = () => {
    menu.$destroy()
  }

  await runtime.tick()
  const button = target.querySelector('button')
  if (button === null) {
    throw new Error('The Inbox menu did not render its button')
  }
  return { button, archiveAll, readAll, unreadAll, settle: runtime.tick }
}

afterEach(() => {
  destroyMenu?.()
  destroyPopup?.()
  destroyMenu = undefined
  destroyPopup = undefined
  document.body.replaceChildren()
})

test('gives the icon-only Inbox menu an accessible name', async () => {
  const { button } = await mountInboxMenu()

  expect(button.textContent?.trim()).toBe('')
  expect(button.getAttribute('aria-label')).toBe(moreActions)
})

test('opens the Inbox menu with the keyboard, runs an entry and dismisses it with Escape', async () => {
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
