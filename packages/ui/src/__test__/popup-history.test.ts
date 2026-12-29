// SPDX-License-Identifier: EPL-2.0
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { get, writable, type Writable } from 'svelte/store'
import * as locationModule from '../location'
import * as modals from '../modals'
import * as popupHistory from '../popup-history'
import * as popups from '../popups'
import type { AnySvelteComponent, DeviceOptions } from '../types'
import { type ComponentConstructor, componentRuntime, type MountedComponent } from './svelte-component'

const { location: routerLocation, navigate } = locationModule
const { modalStore } = modals

const ui = resolve(__dirname, '..')
const page = '/workbench/w'
const previous = '/first'

const narrowScreen = {
  docWidth: 600,
  docHeight: 900,
  isPortrait: true,
  isMobile: true,
  navigator: { visible: true, float: false, direction: 'vertical' },
  fontSize: 16,
  size: null,
  sizes: { xs: false, sm: false, md: false, lg: false, xl: false, xxl: false },
  minWidth: true,
  twoRows: true,
  firstDayOfWeek: 1
} satisfies Partial<DeviceOptions>

/** A desktop browser window that is zoomed in: the visible width shrinks, the layout width does not. */
const zoomed: Partial<DeviceOptions> = {
  docWidth: 1280,
  docHeight: 800,
  isPortrait: false,
  isMobile: false,
  minWidth: false,
  twoRows: false
}

interface Host {
  host: MountedComponent
  device: Writable<DeviceOptions>
  runtime: ReturnType<typeof componentRuntime>
}

/** Waits with a time limit, since the browser reports a traversal asynchronously. */
async function until (condition: () => boolean, what: string, timeout = 2000): Promise<void> {
  const end = Date.now() + timeout
  while (!condition()) {
    if (Date.now() >= end) {
      throw new Error(`Timed out waiting for ${what}`)
    }
    await sleep(5)
  }
}

let mounted: Host | undefined

/** Shows the real popup list; its modules are the ones Jest has loaded. */
function mount (screen: Partial<DeviceOptions> = {}, desktopPlatform = false): Host {
  const runtime = componentRuntime()
  const device = writable<DeviceOptions>({ ...(narrowScreen as DeviceOptions), ...screen })
  runtime.modules.set(
    resolve(ui, 'location'),
    desktopPlatform ? { ...locationModule, desktopPlatform: true } : locationModule
  )
  runtime.modules.set(resolve(ui, 'popup-history'), popupHistory)
  runtime.modules.set(resolve(ui, 'popups'), popups)
  runtime.modules.set(resolve(ui, 'modals'), modals)
  runtime.modules.set(ui, {
    deviceOptionsStore: device,
    resizeObserver: () => ({ destroy: () => {} }),
    testing: false,
    checkAdaptiveMatching: () => false
  })
  const Popup = runtime.load(resolve(ui, 'components', 'Popup.svelte')).default as ComponentConstructor
  mounted = { host: new Popup({ target: document.body }), device, runtime }
  return mounted
}

function content (world: Host, script: string, name: string): AnySvelteComponent {
  return world.runtime.evaluate(
    `<script>${script}</script><div class="popup-content"><input /></div>`,
    resolve(ui, `${name}.svelte`)
  ).default as AnySvelteComponent
}

function show (world: Host, guarded = false): popups.PopupResult {
  const component = content(
    world,
    guarded ? `export function canClose () { return document.body.dataset.refuse !== 'true' }` : '',
    guarded ? 'popup-history-guarded' : 'popup-history-plain'
  )
  return popups.showPopup(component, {}, 'centered')
}

function popupIds (): string[] {
  return get(modalStore)
    .filter((modal) => modal.type === 'popup')
    .map((modal) => (modal as popups.CompAndProps).id)
}

/** Identifier stored in the current history entry for an open popup. */
function currentPopupId (): string | undefined {
  return (history.state as { popup?: { id: string } } | null)?.popup?.id
}

/** A narrow screen on the second of two pages. */
function narrow (): Host {
  navigate({ path: ['first'] })
  navigate({ path: ['workbench', 'w'] })
  return mount()
}

afterEach(async () => {
  mounted?.host.$destroy()
  mounted = undefined
  modalStore.set([])
  document.body.innerHTML = ''
  document.body.removeAttribute('data-refuse')
  localStorage.clear()
  await sleep(30)
})

describe('popup history on a wide screen', () => {
  it('leaves the browser history to navigate() while zoomed in', async () => {
    const world = mount(zoomed)
    navigate({ path: ['zoomed'] })
    const length = history.length

    /* eslint-disable @typescript-eslint/unbound-method -- The functions are compared, not called. */
    const push = history.pushState
    const replace = history.replaceState
    const popup = show(world)
    await world.runtime.tick()
    popup.close()
    navigate({ path: ['zoomed', 'next'] })
    expect(history.pushState).toBe(push)
    expect(history.replaceState).toBe(replace)
    /* eslint-enable @typescript-eslint/unbound-method */

    expect(history.length).toBe(length + 1)
    expect(history.state).toBeNull()
  })

  it('passes same-address history changes to the router on a wide screen', async () => {
    mount(zoomed)
    navigate({ path: ['zoomed'] })
    const router = jest.fn()
    const stop = routerLocation.subscribe(router)
    router.mockClear()
    history.pushState({ sameAddress: true }, '')
    try {
      history.back()
      await until(() => history.state === null, 'the same-address entry to be left')
      expect(router).toHaveBeenCalledTimes(1)
    } finally {
      stop()
    }
  })

  it('closes the top popup on Escape and keeps the focus handling of the page', async () => {
    const world = mount(zoomed)
    navigate({ path: ['zoomed'] })
    const length = history.length
    const trigger = document.createElement('button')
    document.body.append(trigger)
    trigger.focus()
    const onClose = jest.fn()

    popups.showPopup(content(world, '', 'popup-history-escape'), {}, trigger, onClose)
    await world.runtime.tick()
    expect(document.activeElement).toBe(document.body)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await sleep(1)

    expect(popupIds()).toHaveLength(0)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledWith(undefined)
    expect(document.activeElement).toBe(document.body)
    expect(history.length).toBe(length)
  })
})

describe('popup history in the desktop app', () => {
  it('stays off in a narrow window', async () => {
    const world = mount({}, true)
    navigate({ path: ['desktop'] })
    const length = history.length
    const state = history.state

    const popup = show(world)
    await world.runtime.tick()
    popup.close()

    expect(history.length).toBe(length)
    expect(history.state).toBe(state)
  })
})

describe('popup history on a narrow screen', () => {
  it('adds an entry with the same address for a popup and none for a docked one', async () => {
    const world = narrow()
    const length = history.length

    const popup = show(world)
    await world.runtime.tick()
    expect(history.length).toBe(length + 1)
    expect(window.location.pathname).toBe(page)
    expect(currentPopupId()).toBe(popup.id)

    localStorage.setItem('dock-popup', 'pinned')
    popups.showPopup(content(world, '', 'popup-history-docked'), {}, 'right', undefined, undefined, {
      category: 'popup',
      overlay: true,
      refId: 'pinned'
    })
    await world.runtime.tick()
    expect(history.length).toBe(length + 1)
  })

  it('closes the top popup on Back and nested popups one by one', async () => {
    const world = narrow()
    const outer = show(world)
    const inner = show(world)
    await world.runtime.tick()
    expect(currentPopupId()).toBe(inner.id)

    history.back()
    await until(() => popupIds().length === 1, 'the top popup to close')

    expect(popupIds()).toEqual([outer.id])
    expect(currentPopupId()).toBe(outer.id)
    expect(window.location.pathname).toBe(page)

    history.back()
    await until(() => popupIds().length === 0, 'the next popup to close')

    expect(currentPopupId()).toBeUndefined()
    expect(window.location.pathname).toBe(page)
  })

  it('keeps a popup open and restores its entry when the popup refuses to close', async () => {
    const world = narrow()
    document.body.setAttribute('data-refuse', 'true')
    const popup = show(world, true)
    await world.runtime.tick()
    expect(currentPopupId()).toBe(popup.id)
    let traversals = 0
    const count = (): void => {
      traversals++
    }
    window.addEventListener('popstate', count)

    history.back()
    await until(() => traversals === 2, 'the entry to be restored')

    expect(popupIds()).toEqual([popup.id])
    expect(currentPopupId()).toBe(popup.id)
    expect(window.location.pathname).toBe(page)
  })

  it.each(['close', 'Escape', 'outside'] as const)(
    'takes the entry back when the popup is closed by %s and keeps the router still',
    async (kind) => {
      const world = narrow()
      const popup = popups.showPopup(content(world, '', 'popup-history-closed'), {}, 'centered')
      await world.runtime.tick()
      expect(currentPopupId()).toBe(popup.id)
      const router = jest.fn()
      const stop = routerLocation.subscribe(router)
      router.mockClear()

      if (kind === 'close') {
        popup.close()
      } else if (kind === 'Escape') {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      } else {
        document.querySelector('.modal-overlay')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      }
      await until(() => currentPopupId() === undefined, 'the entry to be taken back')

      expect(window.location.pathname).toBe(page)
      expect(router).not.toHaveBeenCalled()
      stop()
    }
  )

  it('can open another popup after a history traversal does not fire popstate', async () => {
    const world = narrow()
    const first = show(world)
    const back = jest.spyOn(history, 'back').mockImplementation(() => {})
    try {
      first.close()
      await until(() => back.mock.calls.length === 1, 'the history traversal to start')
      const next = show(world)
      await until(() => currentPopupId() === next.id, 'history to recover after the traversal stalls')
      expect(window.location.pathname).toBe(page)
      expect(popupIds()).toEqual([next.id])
    } finally {
      back.mockRestore()
    }
  })

  it('keeps the router on the same page during two fast Back presses on a guarded popup', async () => {
    const world = narrow()
    document.body.setAttribute('data-refuse', 'true')
    const popup = show(world, true)
    await world.runtime.tick()
    const router = jest.fn()
    const stop = routerLocation.subscribe(router)
    router.mockClear()
    try {
      history.back()
      await sleep(1)
      history.back()
      await sleep(100)
      await until(() => currentPopupId() === popup.id, 'the guarded entry to be restored')
      expect(popupIds()).toEqual([popup.id])
      expect(window.location.pathname).toBe(page)
      expect(router).not.toHaveBeenCalled()
    } finally {
      stop()
    }
  })

  it('replaces the popup entry when navigate() is called with an open popup', async () => {
    const world = narrow()
    const popup = show(world)
    await world.runtime.tick()
    expect(currentPopupId()).toBe(popup.id)
    const length = history.length

    navigate({ path: ['next'] })

    expect(window.location.pathname).toBe('/next')
    expect(get(routerLocation).path).toEqual(['next'])
    expect(popupIds()).toHaveLength(0)
    expect(history.length).toBe(length)
    await sleep(50)
    expect(window.location.pathname).toBe('/next')

    history.back()
    await until(() => window.location.pathname === page, 'the previous page')
  })

  it('replaces the popup entry when the popup is closed right before navigate()', async () => {
    const world = narrow()
    const popup = show(world)
    await world.runtime.tick()
    expect(currentPopupId()).toBe(popup.id)

    popup.close()
    navigate({ path: ['next'] })

    expect(window.location.pathname).toBe('/next')
    expect(get(routerLocation).path).toEqual(['next'])
    await sleep(50)
    expect(window.location.pathname).toBe('/next')

    history.back()
    await until(() => window.location.pathname === page, 'the previous page')
  })

  it('replaces the message link page while its menu is open', async () => {
    const world = narrow()
    navigate({ path: ['workbench', 'w'], query: { message: 'highlighted' } }, true)
    show(world)
    await world.runtime.tick()

    navigate({ path: ['workbench', 'w'] }, true)
    await until(() => window.location.search === '', 'the highlight query to be cleared')

    history.back()
    await sleep(70)
    expect(window.location.pathname + window.location.search).toBe(previous)
    expect(get(routerLocation).path).toEqual(['first'])
  })

  it.each([false, true])(
    'can go forward after leaving nested popups (workspace change: %s)',
    async (switchWorkspace) => {
      const world = narrow()
      const outer = show(world)
      const inner = show(world)
      await world.runtime.tick()
      const next = switchWorkspace ? '/workbench/other' : '/workbench/w/next'
      const stop = routerLocation.subscribe((loc) => {
        if ('/' + loc.path.join('/') !== next) return
        if (switchWorkspace) world.host.$destroy()
        else outer.close()
      })

      try {
        if (switchWorkspace) {
          inner.close()
          outer.close()
        }
        navigate({ path: next.slice(1).split('/') })
        await until(() => window.location.pathname === next, 'the destination')
        if (switchWorkspace) mount()

        history.back()
        await until(() => window.location.pathname === page, 'the previous page')
        await sleep(50)
        history.forward()
        await sleep(70)
        expect(window.location.pathname).toBe(next)
        expect('/' + get(routerLocation).path.join('/')).toBe(next)
      } finally {
        stop()
      }
    }
  )

  it.each([false, true])('finishes a delayed close during navigation (popup list removed: %s)', async (unmount) => {
    const world = narrow()
    const popup = show(world)
    await world.runtime.tick()
    const back = jest.spyOn(history, 'back').mockImplementation(() => {})
    const next = unmount ? '/workbench/other' : '/workbench/w/next'
    try {
      popup.close()
      await until(() => back.mock.calls.length === 1, 'the history traversal to start')
      await sleep(5)
      navigate({ path: next.slice(1).split('/') })
      if (unmount) world.host.$destroy()
      back.mockRestore()
      history.back()
      await sleep(70)
      expect(window.location.pathname).toBe(next)
      expect('/' + get(routerLocation).path.join('/')).toBe(next)
    } finally {
      back.mockRestore()
    }
  })

  it('keeps the history consistent when navigate() is called with nested popups', async () => {
    const world = narrow()
    const outer = show(world)
    show(world)
    await world.runtime.tick()
    expect(popupIds()).toHaveLength(2)

    navigate({ path: ['next'] })

    await until(() => window.location.pathname === '/next', 'the destination')
    expect(popupIds()).toEqual([outer.id])
    expect(currentPopupId()).toBe(outer.id)

    history.back()
    await until(() => popupIds().length === 0, 'the remaining popup to close')
    expect(window.location.pathname).toBe('/next')

    history.back()
    await until(() => window.location.pathname === page, 'the previous page')
  })

  it.each([1, 5])('closes two popups with Back presses %i ms apart and stays on the page', async (ms) => {
    const world = narrow()
    show(world)
    const inner = show(world)
    await world.runtime.tick()
    expect(currentPopupId()).toBe(inner.id)

    history.back()
    await sleep(ms)
    history.back()
    await until(() => popupIds().length === 0, 'both popups to close')
    await sleep(50)

    expect(window.location.pathname).toBe(page)
  })

  it.each([1, 5])('goes back exactly one page when Back is pressed twice %i ms apart', async (ms) => {
    const world = narrow()
    const popup = show(world)
    await world.runtime.tick()
    expect(currentPopupId()).toBe(popup.id)

    history.back()
    await sleep(ms)
    history.back()
    await until(() => window.location.pathname === previous, 'the previous page')
    await sleep(50)

    expect(window.location.pathname).toBe(previous)
    expect(popupIds()).toHaveLength(0)
  })

  it('removes the leftover entry of a popup after a reload', async () => {
    const world = narrow()
    const popup = show(world)
    await world.runtime.tick()
    expect(currentPopupId()).toBe(popup.id)

    // Nothing of the previous page is left but the history entry.
    world.host.$destroy()
    modalStore.set([])
    mount()

    await until(() => currentPopupId() === undefined, 'the leftover entry to be removed')
    expect(window.location.pathname).toBe(page)
  })

  it('gives a popup that opens while the leftover entry of a reload is left its own entry', async () => {
    const world = narrow()
    const first = show(world)
    await world.runtime.tick()
    expect(currentPopupId()).toBe(first.id)
    world.host.$destroy()
    modalStore.set([])
    const length = history.length

    const again = mount()
    const popup = show(again)

    await until(() => currentPopupId() === popup.id, 'the entry of the new popup')
    expect(window.location.pathname).toBe(page)
    expect(history.length).toBe(length)
  })

  it('keeps the popup open and takes its entry back when the screen gets wide', async () => {
    const world = narrow()
    const popup = show(world)
    await world.runtime.tick()
    expect(currentPopupId()).toBe(popup.id)

    world.device.set({ ...get(world.device), ...zoomed })
    await until(() => currentPopupId() === undefined, 'the entry to be taken back')

    expect(popupIds()).toEqual([popup.id])
    expect(window.location.pathname).toBe(page)

    world.device.set({ ...get(world.device), ...narrowScreen })
    await until(() => currentPopupId() === popup.id, 'the entry to be added again')
  })
})
