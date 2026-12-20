// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { componentRuntime, type ComponentConstructor, type MountedComponent } from './svelte-component'

interface Action {
  id: string
  label: string
  callback: () => void
}

type Runtime = ReturnType<typeof componentRuntime>

interface Fixture {
  runtime: Runtime
  /** The substitute of the theme store; its language selects the translations. */
  theme: { set: (value: { language: string }) => void }
}

const ui = resolve(__dirname, '..')
const components = resolve(ui, 'components')
const english = new Map(
  Object.entries(jest.requireActual<{ string: Record<string, string> }>('../../lang/en.json').string)
)
const german = new Map(
  Object.entries(jest.requireActual<{ string: Record<string, string> }>('../../lang/de.json').string)
)

let mounted: MountedComponent[] = []

/** Waits for pending work and for the selection throttle of the menu list, then lets Svelte flush. */
async function settle (runtime: Runtime): Promise<void> {
  await delay(40)
  await runtime.tick()
}

/** jsdom leaves the default action of a key to the test, so the click of Enter follows the key itself. */
function pressEnter (element: HTMLElement): void {
  const dispatched = element.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true })
  )
  if (dispatched) element.click()
}

/** Sends a key to the control that has the focus. */
function pressKey (key: 'ArrowDown' | 'Enter' | 'Escape'): void {
  const element = document.activeElement
  if (!(element instanceof HTMLElement)) {
    throw new Error('No control has the focus')
  }
  element.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }))
}

function headerButtons (): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('.antiNav-subheader button'))
}

/** The labels of the entries of the open action menu. */
function menuEntries (): Array<string | null> {
  return Array.from(document.querySelectorAll('.selectPopup .menu-item .label')).map((entry) => entry.textContent)
}

/** The label of the highlighted entry of the open action menu. */
function selectedEntry (): string | null | undefined {
  return document.querySelector('.selectPopup .list-item.selection .menu-item .label')?.textContent
}

/** Runs the real header button with its real buttons and popup portal; only services are substitutes. */
async function mountHeader (actions: Action[]): Promise<Fixture> {
  const runtime = componentRuntime()
  const store = runtime.evaluate("export { writable } from 'svelte/store'", resolve(ui, 'header-button-store.ts'))
  const { writable } = store as { writable: <T>(value: T) => unknown }
  const theme = writable({ language: 'en' }) as { set: (value: { language: string }) => void }
  const services: Record<string, unknown> = {
    checkAdaptiveMatching: () => false,
    deviceOptionsStore: writable({ size: 'lg' }),
    mouseAttractor: (op: () => void) => op,
    resizeObserver: () => ({}),
    testing: false
  }
  // Services are registered first; the real buttons, popups and tooltips join them once they are loaded.
  runtime.modules.set(ui, services)
  runtime.modules.set(resolve(ui, 'index'), services)
  runtime.modules.set(resolve(ui, 'types'), {})
  runtime.modules.set(resolve(ui, 'lazy'), { isLazyEnabled: () => false })
  runtime.modules.set(resolve(ui, 'plugin'), { default: { string: { MoreActions: 'ui:string:MoreActions' } } })
  runtime.modules.set('@hcengineering/core', {
    checkPermission: async () => false,
    getCurrentAccount: () => ({ role: 'User' }),
    hasAccountRole: () => false
  })
  runtime.modules.set('@hcengineering/analytics', { Analytics: { handleEvent: () => {} } })
  runtime.modules.set('@hcengineering/theme', { themeStore: theme })
  // Strings of the ui plugin are translated with the language files of the package, other labels are passed through.
  runtime.modules.set('@hcengineering/platform', {
    getMetadata: () => undefined,
    translate: async (label: string) => label,
    translateCB: (
      label: string,
      _params: unknown,
      language: string | undefined,
      translate: (value: string) => void
    ) => {
      const dictionary = language === 'de' ? german : english
      translate(dictionary.get(label.replace('ui:string:', '')) ?? label)
    }
  })
  Object.assign(services, runtime.load(resolve(ui, 'popups.ts')), runtime.load(resolve(ui, 'tooltips.ts')))
  services.Button = runtime.load(resolve(components, 'Button.svelte')).default
  services.ButtonWithDropdown = runtime.load(resolve(components, 'ButtonWithDropdown.svelte')).default
  services.Icon = runtime.load(resolve(components, 'Icon.svelte')).default
  services.Label = runtime.load(resolve(components, 'Label.svelte')).default
  services.Loading = runtime.load(resolve(components, 'Loading.svelte')).default
  services.SelectPopup = runtime.load(resolve(components, 'SelectPopup.svelte')).default
  services.IconAdd = runtime.load(resolve(components, 'icons/Add.svelte')).default
  services.IconDropdown = runtime.load(resolve(components, 'icons/Dropdown.svelte')).default

  const Popup = runtime.load(resolve(components, 'Popup.svelte')).default as ComponentConstructor
  mounted.push(new Popup({ target: document.body }))

  const target = document.createElement('div')
  document.body.append(target)
  const HeaderButton = runtime.load(resolve(components, 'HeaderButton.svelte')).default as ComponentConstructor
  mounted.push(
    new HeaderButton({
      target,
      props: {
        client: {},
        loading: false,
        mainActionId: actions[0].id,
        visibleActions: actions.map((action) => action.id),
        actions
      }
    })
  )
  await settle(runtime)
  return { runtime, theme }
}

beforeAll(() => {
  // jsdom has no layout, so there is nothing to scroll a selected menu entry into.
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => {} })
})

afterEach(() => {
  for (const component of mounted) component.$destroy()
  mounted = []
  document.body.replaceChildren()
})

test('gives the action menu of the header an accessible name', async () => {
  await mountHeader([
    { id: 'create', label: 'tracker:string:NewIssue', callback: () => {} },
    { id: 'project', label: 'tracker:string:CreateProject', callback: () => {} }
  ])

  const buttons = headerButtons()
  expect(buttons).toHaveLength(2)
  const [main, menu] = buttons
  // The main action keeps the name of its visible label.
  expect(main.textContent?.trim()).toBe('tracker:string:NewIssue')
  expect(main.getAttribute('aria-label')).toBeNull()
  // The menu shows an icon only; the text of its tooltip is its accessible name.
  expect(menu.textContent?.trim()).toBe('')
  expect(menu.getAttribute('aria-label')).toBe('More actions')
})

test('names the action menu of the header in the language of the theme', async () => {
  const { runtime, theme } = await mountHeader([
    { id: 'create', label: 'tracker:string:NewIssue', callback: () => {} },
    { id: 'project', label: 'tracker:string:CreateProject', callback: () => {} }
  ])
  const menu = headerButtons()[1]

  expect(menu.getAttribute('aria-label')).toBe('More actions')
  theme.set({ language: 'de' })
  await settle(runtime)
  expect(menu.getAttribute('aria-label')).toBe('Weitere Aktionen')
})

test('opens the action menu of the header with the keyboard, runs an entry and dismisses it with Escape', async () => {
  const create = jest.fn()
  const project = jest.fn()
  const { runtime } = await mountHeader([
    { id: 'create', label: 'tracker:string:NewIssue', callback: create },
    { id: 'project', label: 'tracker:string:CreateProject', callback: project }
  ])
  const menu = headerButtons()[1]

  menu.focus()
  expect(document.activeElement).toBe(menu)
  pressEnter(menu)
  await settle(runtime)
  expect(document.activeElement).toBe(document.querySelector('.selectPopup'))
  expect(menuEntries()).toEqual(['tracker:string:NewIssue', 'tracker:string:CreateProject'])

  pressKey('ArrowDown')
  await runtime.tick()
  expect(selectedEntry()).toBe('tracker:string:CreateProject')

  pressKey('Enter')
  await settle(runtime)
  expect(document.querySelector('.selectPopup')).toBeNull()
  expect(project).toHaveBeenCalledTimes(1)
  expect(create).not.toHaveBeenCalled()

  menu.focus()
  pressEnter(menu)
  await settle(runtime)
  expect(menuEntries()).toHaveLength(2)
  pressKey('Escape')
  await settle(runtime)
  expect(document.querySelector('.selectPopup')).toBeNull()
  expect(project).toHaveBeenCalledTimes(1)
  expect(create).not.toHaveBeenCalled()
})

test('keeps the visible label as the name of a single action', async () => {
  const create = jest.fn()
  await mountHeader([{ id: 'create', label: 'tracker:string:NewIssue', callback: create }])

  const buttons = headerButtons()
  expect(buttons).toHaveLength(1)
  expect(buttons[0].textContent?.trim()).toBe('tracker:string:NewIssue')
  expect(buttons[0].getAttribute('aria-label')).toBeNull()
  buttons[0].click()
  expect(create).toHaveBeenCalledTimes(1)
})
