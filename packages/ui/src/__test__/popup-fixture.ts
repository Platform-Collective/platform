// SPDX-License-Identifier: EPL-2.0
import { resolve } from 'node:path'
import type { ComponentType, SvelteComponent } from 'svelte'
import { componentRuntime } from './svelte-component'

const ui = resolve(__dirname, '..')

/** The sources of the ui package. */
export const uiSource = ui

/** Joins path parts to an absolute path, for tests of a package without the node types. */
export const joinPath = resolve

/** The place a popup is opened at: a point, as `getEventPositionElement` describes a click. */
const anchor = {
  getBoundingClientRect: () => ({ top: 0, left: 0, right: 1, bottom: 1, width: 1, height: 1 })
}

/** A readable store that holds one value. */
function store<T> (value: T): { subscribe: (run: (value: T) => void) => () => void } {
  return {
    subscribe: (run) => {
      run(value)
      return () => {}
    }
  }
}

/** The operations on popups of the ui package that the fixture uses. */
interface Popups {
  showPopup: (
    component: unknown,
    props: Record<string, unknown>,
    element?: unknown,
    onClose?: (result: unknown) => void
  ) => void
}

export interface PopupFixture {
  /** The browser runtime, with substitutes for the services the ui package relies on. */
  runtime: ReturnType<typeof componentRuntime>
  /** The menu of the ui package. */
  Menu: ComponentType
  /** Mounts the popup frame into the document body: it renders what the popup store holds. */
  mountFrame: () => SvelteComponent
  /** Shows a component as a popup opened at a point, as the ui package shows one for a click. */
  showPopup: (component: unknown, props: Record<string, unknown>, onClose?: (result: unknown) => void) => void
  /** Closes every popup and unmounts the frame. */
  closeAll: () => void
}

/**
 * The real popup frame, popup store, menu and pointer tracker of the ui package in one browser runtime.
 * Labels show as their text; icons and services from outside the ui package are left out.
 */
export function popupFixture (): PopupFixture {
  const runtime = componentRuntime()
  const empty = runtime.evaluate('', resolve(ui, 'popup-empty-fixture.svelte')).default
  let nextId = 0
  runtime.modules.set('@hcengineering/core', { generateId: () => `popup-${nextId++}` })
  runtime.modules.set('@hcengineering/platform', {})
  runtime.modules.set('@hcengineering/analytics', { Analytics: { handleError: () => {} } })
  runtime.modules.set(resolve(ui, 'tooltips'), { dismissTriggerTooltip: () => {} })
  runtime.modules.set(resolve(ui, 'resize'), { resizeObserver: () => {} })
  runtime.modules.set(resolve(ui, 'plugin'), { default: { string: {} } })
  runtime.modules.set(resolve(ui, 'types'), {})
  runtime.modules.set(resolve(ui, 'components/Icon.svelte'), { default: empty })
  runtime.modules.set(
    resolve(ui, 'components/Label.svelte'),
    runtime.evaluate(
      '<script>export let label; export let params;</script>{label}',
      resolve(ui, 'popup-label-fixture.svelte')
    )
  )
  // The popup frame asks the ui package for the device and the resize observer.
  runtime.modules.set(resolve(ui), {
    deviceOptionsStore: store({ size: 'lg', isMobile: false, isPortrait: false, docWidth: 1280, docHeight: 800 }),
    resizeObserver: () => {},
    testing: store(false),
    checkAdaptiveMatching: () => false
  })

  const popups = runtime.load(resolve(ui, 'popups.ts')) as unknown as Popups
  const { modalStore } = runtime.load(resolve(ui, 'modals.ts')) as { modalStore: { set: (held: unknown[]) => void } }
  const Popup = runtime.load(resolve(ui, 'components/Popup.svelte')).default as ComponentType
  const Menu = runtime.load(resolve(ui, 'components/Menu.svelte')).default as ComponentType
  let frame: SvelteComponent | undefined

  return {
    runtime,
    Menu,
    mountFrame: () => {
      const mounted = new Popup({ target: document.body })
      frame = mounted
      return mounted
    },
    showPopup: (component, props, onClose) => {
      popups.showPopup(component, props, anchor, onClose)
    },
    closeAll: () => {
      frame?.$destroy()
      frame = undefined
      modalStore.set([])
    }
  }
}

/** The labels of the menu items a popup shows, in order; a separator between two groups is reported as `null`. */
export function menuRows (popup: Element): Array<string | null> {
  return Array.from(popup.querySelectorAll('.ap-menuItem'), (item) =>
    item.classList.contains('separator') ? null : (item.textContent?.trim() ?? '')
  )
}

/** The popups the frame shows, the topmost last. */
export function openMenus (): Element[] {
  return Array.from(document.body.querySelectorAll('.popup'))
}
