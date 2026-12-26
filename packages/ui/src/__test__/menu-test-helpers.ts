// SPDX-License-Identifier: EPL-2.0
import { resolve } from 'node:path'
import { componentRuntime, type ComponentConstructor, type MountedComponent } from './svelte-component'

const ui = resolve(__dirname, '..')
const components = resolve(ui, 'components')
type Runtime = ReturnType<typeof componentRuntime>

export const cleanup: MountedComponent[] = []

export const cleanupMenu = (): void => {
  for (const component of cleanup.splice(0).reverse()) component.$destroy()
  document.body.replaceChildren()
}

// jsdom does not implement the default click on Enter; dispatch it explicitly.
export const pressEnter = (element: HTMLElement): void => {
  const dispatched = element.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true })
  )
  if (dispatched) element.click()
}

export const pressKey = (key: 'ArrowDown' | 'Enter' | 'Escape'): void => {
  const element = document.activeElement
  if (!(element instanceof HTMLElement)) throw new Error('No control has the focus')
  element.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }))
}

export const mountPopup = (runtime: Runtime): void => {
  const Popup = runtime.load(resolve(components, 'Popup.svelte')).default as ComponentConstructor
  cleanup.push(new Popup({ target: document.body }))
}

export const createInboxRuntime = (
  label: string,
  translation: string
): {
  runtime: Runtime
  services: Record<string, unknown>
  empty: unknown
} => {
  const runtime = componentRuntime()
  const store = runtime.evaluate("export { writable } from 'svelte/store'", resolve(ui, 'test-menu-store.ts'))
  const { writable } = store as { writable: <T>(value: T) => unknown }
  const empty = runtime.evaluate('', resolve(ui, 'test-empty-icon.svelte')).default
  const services: Record<string, unknown> = {
    checkAdaptiveMatching: () => false,
    deviceOptionsStore: writable({ size: 'lg' }),
    resizeObserver: () => ({}),
    testing: false
  }
  runtime.modules.set(ui, services)
  runtime.modules.set(resolve(ui, 'index'), services)
  runtime.modules.set(resolve(ui, 'types'), {})
  runtime.modules.set(resolve(ui, 'plugin'), { default: { string: { MoreActions: label } } })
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
    translateCB: (value: string, _params: unknown, _language: string | undefined, callback: (v: string) => void) => {
      callback(value === label ? translation : value)
    }
  })
  runtime.modules.set('@hcengineering/theme', { themeStore: writable({ language: 'en' }) })
  runtime.modules.set('@hcengineering/analytics', { Analytics: { handleError: () => {} } })
  return { runtime, services, empty }
}
