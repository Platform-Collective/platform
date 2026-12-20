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

interface HeaderFixture {
  button: HTMLButtonElement
  settle: () => Promise<void>
}

const { componentRuntime } = jest.requireActual<{ componentRuntime: () => ComponentRuntime }>(
  './svelte-component'
)
const ui = resolve(__dirname, '..')
const components = resolve(ui, 'components')
const inboxComponents = resolve(__dirname, '../../../../plugins/inbox-resources/src/components')
const moreActionsLabel = 'ui:string:MoreActions'
const moreActions = 'More actions'
const strings = {
  Inbox: 'inbox:string:Inbox',
  ReadAll: 'inbox:string:ReadAll',
  ClearAll: 'inbox:string:ClearAll',
  Clearing: 'inbox:string:Clearing',
  Reading: 'inbox:string:Reading'
}
const entries = [strings.ReadAll, strings.ClearAll]

let destroyPopup: (() => void) | undefined
let destroyHeader: (() => void) | undefined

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

function menuEntries (): Array<string | null> {
  return Array.from(document.querySelectorAll('.hulyPopup-row__label')).map((entry) => entry.textContent)
}

/** Runs the real communication Inbox header, menu button and popup portal; only services are substitutes. */
async function mountInboxHeader (): Promise<HeaderFixture> {
  const runtime = componentRuntime()
  const store = runtime.evaluate("export { writable } from 'svelte/store'", resolve(__dirname, 'test-header-store.ts'))
  const { writable } = store as { writable: <T>(value: T) => unknown }
  const empty = runtime.evaluate('', resolve(__dirname, 'test-empty-icon.svelte')).default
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
  runtime.modules.set(resolve(ui, 'plugin'), { default: { string: { MoreActions: moreActionsLabel } } })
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
  runtime.modules.set('@hcengineering/core', { SortingOrder: { Ascending: 0 } })
  runtime.modules.set('@hcengineering/platform', {
    getMetadata: () => undefined,
    translateCB: (label: string, _params: unknown, _language: string | undefined, resolve: (value: string) => void) => {
      resolve(label === moreActionsLabel ? moreActions : label)
    }
  })
  runtime.modules.set('@hcengineering/theme', { themeStore: writable({ language: 'en' }) })
  runtime.modules.set('@hcengineering/analytics', { Analytics: { handleError: () => {} } })
  runtime.modules.set('@hcengineering/presentation', {
    getCommunicationClient: () => ({ findNotificationContexts: async () => [] })
  })
  runtime.modules.set('@hcengineering/notification-resources', {
    InboxNotificationsClientImpl: {
      getClient: () => ({ readAllNotifications: async () => {}, removeAllNotifications: async () => {} })
    }
  })
  runtime.modules.set('@hcengineering/view', {
    default: { icon: { CheckCircle: empty }, string: { MoreActions: moreActionsLabel } }
  })
  Object.assign(services, runtime.load(resolve(ui, 'popups.ts')), runtime.load(resolve(ui, 'tooltips.ts')))
  Object.assign(services, {
    ButtonMenu: runtime.load(resolve(components, 'ButtonMenu.svelte')).default,
    IconDelete: empty,
    IconMoreV: runtime.load(resolve(components, 'icons/MoreV.svelte')).default,
    IconSettings: empty,
    Label: empty,
    Loading: empty,
    ModernButton: empty
  })
  runtime.modules.set('@hcengineering/ui', { ...services, default: { string: { MoreActions: moreActionsLabel } } })
  runtime.modules.set(resolve(inboxComponents, '../plugin'), { default: { string: strings } })
  runtime.modules.set(resolve(inboxComponents, 'InboxViewSettings.svelte'), { default: empty })

  const Popup = runtime.load(resolve(components, 'Popup.svelte')).default as ComponentConstructor
  const popup = new Popup({ target: document.body })
  destroyPopup = () => {
    popup.$destroy()
  }

  const target = document.createElement('div')
  document.body.append(target)
  const InboxHeader = runtime.load(resolve(inboxComponents, 'InboxHeader.svelte')).default as ComponentConstructor
  const header = new InboxHeader({ target })
  destroyHeader = () => {
    header.$destroy()
  }

  await runtime.tick()
  const button = target.querySelector<HTMLButtonElement>('button.hulyButton')
  if (button === null) {
    throw new Error('The communication Inbox header did not render its menu button')
  }
  return { button, settle: runtime.tick }
}

afterEach(() => {
  destroyHeader?.()
  destroyPopup?.()
  destroyHeader = undefined
  destroyPopup = undefined
  document.body.replaceChildren()
})

test('names the communication Inbox menu before opening and after Escape', async () => {
  const { button, settle } = await mountInboxHeader()

  expect(button.textContent?.trim()).toBe('')
  expect(button.getAttribute('aria-label')).toBe(moreActions)

  button.focus()
  expect(document.activeElement).toBe(button)
  pressEnter(button)
  await settle()
  expect(menuEntries()).toEqual(entries)

  pressKey('Escape')
  await settle()
  expect(menuEntries()).toEqual([])
  expect(button.getAttribute('aria-label')).toBe(moreActions)
})
