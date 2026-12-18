// SPDX-License-Identifier: EPL-2.0
import { get } from 'svelte/store'
import type { AnyComponent } from '../types'
import type { Plugin, PluginModule, Resources } from '@hcengineering/platform'
import type { CompAndProps } from '../popups'
import type * as Controller from '../overlay'
import type * as Popups from '../popups'
import type * as Router from '../location'

const component = (() => {}) as unknown as AnyComponent
const originalPush = history.pushState.bind(history)
const originalReplace = history.replaceState.bind(history)
const listeners: Array<{ listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions }> =
  []
let controller: typeof Controller
let popups: typeof Popups
let router: typeof Router
let trigger: HTMLButtonElement

async function settle (timeout = 80): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, timeout))
}

async function waitFor (condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    await settle(attempt === 0 ? 80 : 30)
    if (condition()) return
  }
}

function detach (): void {
  for (const { listener, options } of listeners.splice(0)) window.removeEventListener('popstate', listener, options)
  history.pushState = originalPush
  history.replaceState = originalReplace
}

async function load (): Promise<void> {
  jest.resetModules()
  controller = await import('../overlay')
  popups = await import('../popups')
  router = await import('../location')
}

function route (name: string, replace = false): void {
  const state = { application: name, location: { path: [name] } }
  history[replace ? 'replaceState' : 'pushState'](state, '', window.desktopPlatform === true ? undefined : `/${name}`)
  window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }))
}

function child (): CompAndProps {
  return get(popups.popupstore).at(-1) as CompAndProps
}

async function lazy (id?: string, category = 'lazy'): Promise<() => Promise<void>> {
  const { addLocation } = await import('@hcengineering/platform')
  const plugin = `popup-resource-${Math.random().toString(36).slice(2)}`
  let resolveResource: (value: PluginModule<Resources>) => void = () => {}
  addLocation(
    plugin as Plugin,
    async () =>
      await new Promise<PluginModule<Resources>>((resolve) => {
        resolveResource = resolve
      })
  )
  popups.showPopup(`${plugin}:component:Selection` as AnyComponent, {}, undefined, undefined, undefined, {
    id,
    category,
    overlay: true
  })
  await Promise.resolve()
  return async () => {
    resolveResource({ default: async () => ({ component: { Selection: () => {} } }) })
    await settle()
  }
}

describe.each([false, true])('overlay history with state routing %s', (desktop) => {
  beforeEach(async () => {
    detach()
    window.desktopPlatform = desktop
    history.replaceState({ location: { path: ['issue'] } }, '', desktop ? '/shell' : '/issue')
    const add = window.addEventListener.bind(window)
    const trackListener = (
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions
    ): void => {
      if (type === 'popstate' && listener !== null) listeners.push({ listener, options })
      add(type, listener, options)
    }
    jest.spyOn(window, 'addEventListener').mockImplementation(trackListener)
    document.body.innerHTML = '<button>Open selection</button>'
    trigger = document.querySelector('button') as HTMLButtonElement
    trigger.focus()
    await load()
  })

  afterEach(() => {
    detach()
    jest.restoreAllMocks()
    document.body.innerHTML = ''
    delete window.desktopPlatform
  })

  it.each([false, true])('publishes history.go(-2) with guard %s', async (guarded) => {
    route('previous', true)
    route('issue')
    await controller.openOverlay('create', trigger, guarded ? async () => true : undefined)
    history.go(-2)
    await waitFor(() => {
      const path = router.getLocation().path
      return get(controller.overlayStore) === undefined && path.length === 1 && path[0] === 'previous'
    })
    expect(get(controller.overlayStore)).toBeUndefined()
    expect(router.getLocation().path).toEqual(['previous'])
  })

  it.each(['child', 'main', 'replace'])('skips retired %s markers on Forward', async (mode) => {
    await controller.openOverlay('properties', trigger)
    if (mode === 'child') popups.showPopup(component, {})
    if (mode === 'replace') router.navigate({ path: ['destination'] }, true)
    else {
      history.back()
    }
    await waitFor(() =>
      mode === 'child' ? get(popups.popupstore).length === 0 : history.state.hulyOverlay === undefined
    )
    history.forward()
    await waitFor(() => {
      if (mode === 'child') return get(popups.popupstore).length === 0
      const path = router.getLocation().path
      const expected = mode === 'replace' ? 'destination' : 'issue'
      return history.state.hulyOverlay === undefined && path.length === 1 && path[0] === expected
    })
    if (mode === 'child') {
      expect(get(popups.popupstore)).toHaveLength(0)
      history.back()
      await waitFor(() => get(controller.overlayStore) === undefined)
      expect(get(controller.overlayStore)).toBeUndefined()
    } else {
      expect(history.state.hulyOverlay).toBeUndefined()
      expect(router.getLocation().path).toEqual([mode === 'replace' ? 'destination' : 'issue'])
    }
  })

  it('skips retired entries around a native destination', async () => {
    await controller.openOverlay('properties', trigger, async () => true)
    window.location.hash = 'destination'
    await settle()
    history.back()
    await waitFor(() => history.state.hulyOverlay === undefined && window.location.hash === '')
    expect(history.state.hulyOverlay).toBeUndefined()
    expect(window.location.hash).toBe('')
    history.forward()
    await waitFor(() => history.state.hulyOverlay === undefined && window.location.hash === '#destination')
    expect(window.location.hash).toBe('#destination')
    expect(history.state.hulyOverlay).toBeUndefined()
  })

  it('cleans orphan markers and renews reload identity', async () => {
    await controller.openOverlay('properties', trigger)
    const oldOwner: unknown = history.state.hulyOverlay.id
    popups.showPopup(component, {})
    await settle()
    detach()
    await load()
    await settle()
    expect(history.state.hulyOverlay).toBeUndefined()
    await controller.openOverlay('widget', trigger)
    expect(history.state.hulyOverlay.id).not.toEqual(oldOwner)
    history.back()
    await waitFor(() => get(controller.overlayStore) === undefined)
    expect(get(controller.overlayStore)).toBeUndefined()
  })

  it('initializes the current state route without navigation', async () => {
    if (!desktop) return
    expect(router.getLocation().path).toEqual(['issue'])
    route('current', true)
    localStorage.setItem(router.locationStorageKeyId, JSON.stringify({ path: ['other'] }))
    detach()
    const push = jest.spyOn(history, 'pushState')
    await load()
    expect(router.getLocation().path).toEqual(['current'])
    expect(push).not.toHaveBeenCalled()
  })

  it.each([false, true])('handles native hash with guard %s without blocking', async (accepted) => {
    await controller.openOverlay('create', trigger, async () => accepted)
    window.location.hash = 'panel'
    await settle()
    expect(get(controller.overlayStore)).toBe(accepted ? undefined : 'create')
    if (!accepted) expect(window.location.hash).toBe('')
    expect(await controller.closeOverlay()).toBe(false)
  })

  it('retains a competing external traversal', async () => {
    route('previous', true)
    route('issue')
    await controller.openOverlay('properties', trigger)
    popups.showPopup(component, {})
    let unsubscribe = (): void => {}
    const arrived = new Promise<void>((resolve) => {
      unsubscribe = router.location.subscribe(({ path }) => {
        if (path[0] === 'previous') resolve()
      })
    })
    try {
      history.go(-3)
      await Promise.all([controller.closeOverlay(), arrived])
      expect(get(controller.overlayStore)).toBeUndefined()
      expect(router.getLocation().path).toEqual(['previous'])
    } finally {
      unsubscribe()
    }
  })

  it('keeps a confirmation opened by a regular popup before that popup closes', () => {
    const form = popups.showPopup(component, {})
    const confirmation = popups.showPopup(component, {})
    form.close()
    expect(get(popups.popupstore).map(({ id }) => id)).toEqual([confirmation.id])
  })

  it('closes a regular popup category beneath a submenu from a different category', () => {
    popups.showPopup(component, {})
    const submenu = popups.showPopup(component, {}, undefined, undefined, undefined, {
      category: 'submenu',
      overlay: false
    })
    popups.closePopup('popup')
    expect(get(popups.popupstore).map(({ id }) => id)).toEqual([submenu.id])
  })

  it.each(['close-navigate', 'two-navigations', 'open-navigate'])('serializes %s intents', async (mode) => {
    if (mode === 'open-navigate') {
      void controller.openOverlay('properties', trigger)
    } else {
      await controller.openOverlay('properties', trigger)
      if (mode === 'close-navigate') void controller.closeOverlay()
      else router.navigate({ path: ['first'] })
    }
    router.navigate({ path: ['destination'] })
    await settle()
    expect(get(controller.overlayStore)).toBeUndefined()
    expect(router.getLocation().path).toEqual(['destination'])
    if (mode === 'two-navigations') {
      history.back()
      await waitFor(() => {
        const path = router.getLocation().path
        return path.length === 1 && path[0] === 'first'
      })
      expect(router.getLocation().path).toEqual(['first'])
    }
  })

  it.each(['category', 'parent', 'instance'])('invalidates pending popups by %s', async (mode) => {
    await controller.openOverlay('properties', trigger)
    if (mode === 'parent') popups.showPopup(component, {})
    const resolve = await lazy(mode === 'instance' ? 'shared' : undefined)
    if (mode === 'category') popups.closePopup('lazy')
    if (mode === 'parent') await controller.closeOverlay()
    if (mode === 'instance') {
      popups.showPopup(component, {}, undefined, undefined, undefined, {
        id: 'shared',
        category: 'sync',
        overlay: true
      })
    }
    await resolve()
    expect(get(popups.popupstore)).toHaveLength(mode === 'instance' ? 1 : 0)
    expect(history.state.hulyOverlay.level).toBe(mode === 'instance' ? 2 : 1)
  })

  it.each(['existing', 'same-turn', 'unpin', 'pin'])('reconciles %s popup membership', async (mode) => {
    if (mode === 'existing') popups.showPopup(component, {})
    const opening = controller.openOverlay('properties', trigger)
    if (mode === 'same-turn') popups.showPopup(component, {})
    await opening
    if (mode === 'pin' || mode === 'unpin') {
      const popup = popups.showPopup(component, {})
      popups.pin(popup.id)
      await settle()
      if (mode === 'unpin') popups.unpin()
    }
    await settle()
    history.back()
    await waitFor(
      () =>
        get(controller.overlayStore) === (mode === 'pin' ? undefined : 'properties') &&
        get(popups.popupstore).every((p) => p.dock === true)
    )
    expect(get(controller.overlayStore)).toBe(mode === 'pin' ? undefined : 'properties')
    expect(get(popups.popupstore).filter((p) => p.dock !== true)).toHaveLength(0)
  })

  it('preserves guarded children on same-route navigation', async () => {
    await controller.openOverlay('properties', trigger)
    popups.showPopup(component, {})
    child().requestClose = () => false
    router.navigate(router.getCurrentLocation())
    await settle()
    expect(get(popups.popupstore)).toHaveLength(1)
    expect(history.state.hulyOverlay.level).toBe(2)
  })

  it.each(['handle', 'category', 'fixed', 'boundary'])('preserves lower children across a %s barrier', async (mode) => {
    await controller.openOverlay('properties', trigger)
    const lower = popups.showPopup(component, {}, undefined, undefined, undefined, { category: 'lower', overlay: true })
    popups.showPopup(component, {}, undefined, undefined, undefined, {
      category: mode === 'category' ? 'lower' : 'upper',
      overlay: true,
      fixed: mode === 'fixed'
    })
    if (mode === 'handle' || mode === 'category') child().requestClose = () => false
    if (mode === 'category' || mode === 'boundary') popups.closePopup('lower')
    else if (mode === 'fixed') popups.closePopup()
    else lower.close()
    await settle()
    expect(get(popups.popupstore)).toHaveLength(2)
    expect(history.state.hulyOverlay.level).toBe(3)
  })

  it('restores history when a child guard throws', async () => {
    route('previous', true)
    route('issue')
    await controller.openOverlay('properties', trigger)
    popups.showPopup(component, {})
    child().requestClose = () => {
      throw new Error('Cannot close')
    }
    history.go(-3)
    await waitFor(() => {
      const path = router.getLocation().path
      return (
        get(popups.popupstore).length === 1 &&
        get(controller.overlayStore) === 'properties' &&
        path.length === 1 &&
        path[0] === 'issue' &&
        history.state.hulyOverlay?.level === 2
      )
    })
    expect(get(popups.popupstore)).toHaveLength(1)
    expect(get(controller.overlayStore)).toBe('properties')
    expect(router.getLocation().path).toEqual(['issue'])
    expect(history.state.hulyOverlay.level).toBe(2)
  })

  it('restores depth after partial replacement refusal', async () => {
    await controller.openOverlay('properties', trigger)
    popups.showPopup(component, {})
    child().requestClose = () => false
    popups.showPopup(component, {})
    await controller.openOverlay('widget', trigger)
    await settle()
    expect(get(controller.overlayStore)).toBe('properties')
    expect(get(popups.popupstore)).toHaveLength(1)
    expect(history.state.hulyOverlay.level).toBe(2)
  })

  it('returns focus through disconnected replacement triggers', async () => {
    await controller.openOverlay('properties', trigger)
    trigger.focus()
    const popup = popups.showPopup(component, {})
    const inside = document.createElement('button')
    document.body.append(inside)
    inside.focus()
    popup.close()
    const replacement = popups.showPopup(component, {})
    inside.remove()
    await settle()
    replacement.close()
    await settle()
    expect(document.activeElement).toBe(trigger)
  })

  it('retains the stack after rejected multi-entry traversal', async () => {
    route('previous', true)
    route('issue')
    await controller.openOverlay('create', trigger, async () => false)
    popups.showPopup(component, {})
    history.go(-3)
    await waitFor(() => {
      const path = router.getLocation().path
      return (
        path.length === 1 &&
        path[0] === 'issue' &&
        get(controller.overlayStore) === 'create' &&
        get(popups.popupstore).length === 1 &&
        history.state.hulyOverlay?.level === 2
      )
    })
    expect(router.getLocation().path).toEqual(['issue'])
    expect(get(controller.overlayStore)).toBe('create')
    expect(get(popups.popupstore)).toHaveLength(1)
    expect(history.state.hulyOverlay.level).toBe(2)
  })
})
