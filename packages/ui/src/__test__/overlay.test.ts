// SPDX-License-Identifier: EPL-2.0
import { get } from 'svelte/store'
import { addLocation } from '@hcengineering/platform'
import type { Plugin, PluginModule, Resources } from '@hcengineering/platform'
import { closeOverlay, closeOverlayBranch, openOverlay, overlayStore, overlaySourceStore } from '../overlay'
import { closePopup, popupstore, showPopup } from '../popups'
import { getCurrentLocation, getLocation, navigate } from '../location'
import type { AnyComponent } from '../types'

function applicationState (state: Record<string, unknown> = history.state): Record<string, unknown> {
  const { hulyEntry, ...application } = state
  return application
}

async function settle (): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 30))
}

async function waitFor (name: string, condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (condition()) return
    await settle()
  }
  throw new Error(`Timed out waiting for ${name}`)
}

async function back (): Promise<void> {
  history.back()
  await settle()
}

describe('overlay closes once and restores focus', () => {
  let trigger: HTMLButtonElement

  beforeEach(() => {
    history.replaceState({ application: { selection: 'issue' } }, '', '/issue?filter=open#details')
    document.body.innerHTML = '<button>Open</button>'
    trigger = document.querySelector('button') as HTMLButtonElement
    trigger.focus()
  })

  afterEach(async () => {
    for (const popup of get(popupstore)) {
      popup.requestClose = undefined
      popup.options.fixed = false
    }
    while (get(popupstore).length > 0) closePopup()
    await closeOverlay()
    document.body.innerHTML = ''
    jest.restoreAllMocks()
  })

  it('adds one entry, preserves application state and consumes it exactly once', async () => {
    const length = history.length
    const push = jest.spyOn(history, 'pushState')
    const go = jest.spyOn(history, 'go')
    await openOverlay('navigator', trigger)
    expect(get(overlayStore)).toBe('navigator')
    expect(history.length).toBe(length + 1)
    expect(history.state.application).toEqual({ selection: 'issue' })
    expect(location.href).toContain('/issue?filter=open#details')
    expect(await closeOverlay()).toBe(true)
    expect(get(overlayStore)).toBeUndefined()
    expect(applicationState()).toEqual({ application: { selection: 'issue' } })
    expect(document.activeElement).toBe(trigger)
    expect(await closeOverlay()).toBe(false)
    expect(push).toHaveBeenCalledTimes(1)
    expect(go).toHaveBeenCalledTimes(1)
  })

  it('retires an entire owned branch after all children accept', async () => {
    const owner = {}
    await openOverlay('more', trigger, undefined, owner)
    showPopup((() => {}) as unknown as AnyComponent, {})
    const child = get(popupstore).at(-1)!
    let allowed = false
    child.requestClose = () => {
      if (!allowed) return false
      child.close()
      return true
    }
    await settle()
    expect(await closeOverlayBranch(owner)).toBe(false)
    expect(get(overlayStore)).toBe('more')
    expect(get(popupstore)).toContain(child)
    allowed = true
    expect(await closeOverlayBranch(owner)).toBe(true)
    expect(get(overlayStore)).toBeUndefined()
    expect(get(popupstore)).toHaveLength(0)
    expect(history.state.hulyOverlay).toBeUndefined()
    await openOverlay('create', trigger, undefined, {})
    expect(await closeOverlayBranch(owner)).toBe(false)
    expect(get(overlayStore)).toBe('create')
  })

  it.each(['close', 'back', 'replace', 'navigate', 'pin', 'parent-pin'])(
    'retains popup ancestors through navigator %s',
    async (action) => {
      const component = (() => {}) as unknown as AnyComponent
      const lower = showPopup(component, {})
      const parent = showPopup(component, {})
      const container = document.createElement('section')
      container.dataset.overlayPopupId = parent.id
      const nestedTrigger = document.createElement('button')
      container.append(nestedTrigger)
      document.body.append(container)
      nestedTrigger.focus()
      await openOverlay('component-navigator', nestedTrigger)
      await settle()
      expect(history.state.hulyOverlay.level).toBe(1)
      expect(get(popupstore).map((popup) => popup.id)).toEqual([lower.id, parent.id])
      if (action === 'parent-pin') {
        const { pin, unpin } = await import('../popups')
        pin(parent.id)
        await settle()
        expect(history.state.hulyOverlay.level).toBe(1)
        unpin()
        await settle()
        expect(history.state.hulyOverlay.level).toBe(1)
      }
      const child = showPopup(component, {})
      await settle()
      expect(history.state.hulyOverlay.level).toBe(2)
      if (action === 'pin') {
        const { pin, unpin } = await import('../popups')
        pin(child.id)
        await settle()
        expect(history.state.hulyOverlay.level).toBe(1)
        unpin()
        await settle()
        expect(history.state.hulyOverlay.level).toBe(2)
      }
      expect(await closeOverlay()).toBe(true)
      expect(get(popupstore).map((popup) => popup.id)).toEqual([lower.id, parent.id])
      expect(history.state.hulyOverlay.level).toBe(1)
      if (action === 'replace') {
        await openOverlay('widget', trigger)
        expect(history.state.hulyOverlay.level).toBe(1)
      }
      if (action === 'back') await back()
      else if (action === 'navigate') {
        navigate({ path: ['destination'] })
        await settle()
        expect(location.pathname).toBe('/destination')
        await back()
      } else expect(await closeOverlay()).toBe(true)
      expect(get(overlayStore)).toBeUndefined()
      expect(get(popupstore).map((popup) => popup.id)).toEqual(
        action === 'navigate' ? [lower.id] : [lower.id, parent.id]
      )
      expect(history.state.hulyOverlay).toBeUndefined()
      if (action !== 'replace') expect(document.activeElement).toBe(nestedTrigger)
    }
  )

  it('treats a new popup lifetime reusing an ancestor id as a child', async () => {
    const component = (() => {}) as unknown as AnyComponent
    const parent = showPopup(component, {})
    trigger.dataset.overlayPopupId = parent.id
    await openOverlay('component-navigator', trigger)
    parent.close()
    await settle()
    showPopup(component, {}, undefined, undefined, undefined, { id: parent.id, category: 'popup', overlay: true })
    await settle()
    expect(history.state.hulyOverlay.level).toBe(2)
    expect(await closeOverlay()).toBe(true)
    expect(get(popupstore)).toHaveLength(0)
    expect(get(overlayStore)).toBe('component-navigator')
    expect(await closeOverlay()).toBe(true)
  })

  it('uses one main overlay when replacing the navigator', async () => {
    const push = jest.spyOn(history, 'pushState')
    const first = {}
    const second = {}
    await openOverlay('navigator', trigger, undefined, first)
    expect(get(overlaySourceStore)).toBe(first)
    await openOverlay('component-navigator', trigger, undefined, second)
    expect(get(overlaySourceStore)).toBe(second)
    await openOverlay('widget', trigger)
    expect(get(overlayStore)).toBe('widget')
    expect(push).toHaveBeenCalledTimes(1)
    await back()
    expect(get(overlayStore)).toBeUndefined()
    expect(get(overlaySourceStore)).toBeUndefined()
    expect(document.activeElement).toBe(trigger)
  })

  it('closes a real popup first on Back, then the overlay without pushing again', async () => {
    const push = jest.spyOn(history, 'pushState')
    await openOverlay('properties', trigger)
    const onClose = jest.fn()
    showPopup((() => {}) as unknown as AnyComponent, {}, undefined, onClose)
    expect(get(popupstore)).toHaveLength(1)
    await back()
    expect(get(popupstore)).toHaveLength(0)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(get(overlayStore)).toBe('properties')
    await back()
    expect(get(overlayStore)).toBeUndefined()
    expect(push).toHaveBeenCalledTimes(2)
  })

  it('consumes explicit child closes before closing the main overlay', async () => {
    await openOverlay('properties', trigger)
    const popup = showPopup((() => {}) as unknown as AnyComponent, {})
    popup.close()
    await settle()
    expect(get(popupstore)).toHaveLength(0)
    expect(get(overlayStore)).toBe('properties')
    await back()
    expect(get(overlayStore)).toBeUndefined()
  })

  it.each(['result', 'store', 'traversing', 'nested', 'repeated'])(
    'serializes %s child replacement before the next Back',
    async (method) => {
      await openOverlay('properties', trigger)
      const component = (() => {}) as unknown as AnyComponent
      if (method === 'nested') showPopup(component, {})
      let popup = showPopup(component, {})
      const close = (): void => {
        if (method === 'store') closePopup()
        else popup.close()
      }
      const go = jest.spyOn(history, 'go')
      close()
      if (method === 'traversing') {
        for (let attempt = 0; attempt < 20 && go.mock.calls.length === 0; attempt++) await Promise.resolve()
        expect(go).toHaveBeenCalled()
      }
      const replacementTrigger = document.createElement('button')
      document.body.append(replacementTrigger)
      replacementTrigger.focus()
      popup = showPopup(component, {})
      if (method === 'repeated') {
        popup.close()
        replacementTrigger.focus()
        popup = showPopup(component, {})
      }
      const replacementInput = document.createElement('input')
      document.body.append(replacementInput)
      replacementInput.focus()
      await settle()
      const focusedAfterReplacement = document.activeElement
      expect(history.state.hulyOverlay.level).toBe(method === 'nested' ? 3 : 2)
      popup.close()
      await settle()
      expect(document.activeElement).toBe(replacementTrigger)
      if (method === 'nested') {
        await back()
        expect(get(popupstore)).toHaveLength(0)
        expect(get(overlayStore)).toBe('properties')
      }
      expect(history.state.hulyOverlay.level).toBe(1)
      await back()
      expect(get(overlayStore)).toBeUndefined()
      expect(applicationState()).toEqual({ application: { selection: 'issue' } })
      expect(document.activeElement).toBe(trigger)
      expect(focusedAfterReplacement).toBe(replacementInput)
    }
  )

  it.each(['close', 'replace', 'navigate'])('orders main %s after immediate child replacement', async (action) => {
    await openOverlay('properties', trigger)
    const component = (() => {}) as unknown as AnyComponent
    showPopup(component, {}).close()
    showPopup(component, {})
    if (action === 'close') expect(await closeOverlay()).toBe(true)
    if (action === 'replace') await openOverlay('widget', trigger)
    if (action === 'navigate') {
      navigate({ path: ['destination'] })
      for (let attempt = 0; attempt < 100 && location.pathname !== '/destination'; attempt++) await settle()
    }
    await settle()
    expect(get(popupstore)).toHaveLength(0)
    if (action === 'navigate') {
      expect(location.pathname).toBe('/destination')
      await back()
      expect(location.pathname).toBe('/issue')
      expect(applicationState()).toEqual({ application: { selection: 'issue' } })
    } else {
      expect(get(overlayStore)).toBe(action === 'replace' ? 'widget' : 'properties')
      expect(history.state.hulyOverlay.level).toBe(1)
      await back()
    }
    expect(get(overlayStore)).toBeUndefined()
  })

  it('keeps replacement focus when a controller child close is traversing', async () => {
    await openOverlay('properties', trigger)
    const component = (() => {}) as unknown as AnyComponent
    showPopup(component, {})
    const go = jest.spyOn(history, 'go')
    const closing = closeOverlay()
    for (let attempt = 0; attempt < 20 && go.mock.calls.length === 0; attempt++) await Promise.resolve()
    expect(go).toHaveBeenCalled()
    const popup = showPopup(component, {})
    const input = document.createElement('input')
    document.body.append(input)
    input.focus()
    expect(await closing).toBe(true)
    await settle()
    expect(document.activeElement).toBe(input)
    popup.close()
    await settle()
    await back()
    expect(get(overlayStore)).toBeUndefined()
  })

  it('keeps replacement focus when a Back close callback opens another child', async () => {
    await openOverlay('properties', trigger)
    const component = (() => {}) as unknown as AnyComponent
    const input = document.createElement('input')
    document.body.append(input)
    showPopup(component, {}, undefined, () => {
      showPopup(component, {})
      input.focus()
    })
    await back()
    expect(get(popupstore)).toHaveLength(1)
    expect(document.activeElement).toBe(input)
    await back()
    expect(get(popupstore)).toHaveLength(0)
    await back()
    expect(get(overlayStore)).toBeUndefined()
  })

  it('serializes confirmation replacement while the main close guard is pending', async () => {
    let decide: (value: boolean) => void = () => {}
    let allow = false
    await openOverlay('create', trigger, async () => {
      if (allow) return true
      showPopup((() => {}) as unknown as AnyComponent, {})
      return await new Promise<boolean>((resolve) => {
        decide = resolve
      })
    })
    const closing = closeOverlay()
    await settle()
    closePopup()
    showPopup((() => {}) as unknown as AnyComponent, {})
    await settle()
    expect(await closeOverlay()).toBe(true)
    decide(false)
    expect(await closing).toBe(false)
    expect(history.state.hulyOverlay.level).toBe(1)
    allow = true
    await back()
    expect(get(overlayStore)).toBeUndefined()
  })

  it('rejects button close and browser Back without changing URL or content', async () => {
    let allowed = false
    const guard = jest.fn(async () => allowed)
    await openOverlay('create', trigger, guard)
    const url = location.href
    const state = applicationState()
    expect(await closeOverlay()).toBe(false)
    await back()
    expect(get(overlayStore)).toBe('create')
    expect(location.href).toBe(url)
    expect(applicationState()).toEqual(state)
    expect(guard).toHaveBeenCalledTimes(2)
    allowed = true
    await back()
    expect(get(overlayStore)).toBeUndefined()
  })

  it('keeps navigate synchronous and defers destination changes behind the guard', async () => {
    let allowed = false
    await openOverlay('create', trigger, async () => allowed)
    expect(navigate({ path: ['destination'] })).toBe(false)
    await settle()
    expect(location.pathname).toBe('/issue')
    expect(get(overlayStore)).toBe('create')
    allowed = true
    expect(navigate({ path: ['destination'] })).toBe(false)
    await settle()
    expect(location.pathname).toBe('/destination')
    expect(getLocation().path).toEqual(['destination'])
    expect(get(overlayStore)).toBeUndefined()
    await back()
    expect(location.pathname).toBe('/issue')
  })

  it('coalesces competing close requests and awaits a guard only once', async () => {
    let allow: (value: boolean) => void = () => {}
    const guard = jest.fn(
      async () =>
        await new Promise<boolean>((resolve) => {
          allow = resolve
        })
    )
    await openOverlay('create', trigger, guard)
    const first = closeOverlay()
    const second = closeOverlay()
    await Promise.resolve()
    allow(true)
    expect(await first).toBe(true)
    expect(await second).toBe(true)
    expect(guard).toHaveBeenCalledTimes(1)
    expect(get(overlayStore)).toBeUndefined()
  })

  it.each(['properties', 'create', 'widget'] as const)(
    'keeps %s open when navigation has no destination change',
    async (kind) => {
      const guard = jest.fn(async () => true)
      await openOverlay(kind, trigger, guard)
      expect(navigate({ path: ['issue'], query: { filter: 'open' }, fragment: 'details' })).toBe(false)
      await settle()
      expect(get(overlayStore)).toBe(kind)
      expect(guard).not.toHaveBeenCalled()
    }
  )

  it.each(['navigator', 'component-navigator'] as const)(
    'closes %s on current-route selection through main and child guards',
    async (kind) => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }))
      let allowed = false
      let childAllowed = false
      const guard = jest.fn(async () => allowed)
      const component = (() => {}) as unknown as AnyComponent
      const parent = showPopup(component, {})
      const container = document.createElement('section')
      container.dataset.overlayPopupId = parent.id
      container.append(trigger)
      document.body.append(container)
      const url = location.href
      const route = getLocation()
      await openOverlay(kind, trigger, guard)
      showPopup(component, {})
      const child = get(popupstore)[get(popupstore).length - 1]
      child.requestClose = () => {
        if (!childAllowed) return false
        child.close()
        return true
      }
      await settle()
      const push = jest.spyOn(history, 'pushState')
      const publish = jest.fn()
      window.addEventListener('popstate', publish)
      try {
        for (const step of ['main-veto', 'child-veto', 'accept']) {
          allowed = step !== 'main-veto'
          childAllowed = step === 'accept'
          expect(navigate(route)).toBe(false)
          await settle()
          expect(location.href).toBe(url)
          expect(getLocation()).toEqual(route)
          expect(get(overlayStore)).toBe(step === 'accept' ? undefined : kind)
          expect(get(popupstore).map((popup) => popup.id)).toEqual(
            step === 'accept' ? [parent.id] : [parent.id, child.id]
          )
          expect(history.state.hulyOverlay?.level).toBe(step === 'accept' ? undefined : 2)
        }
        expect(document.activeElement).toBe(trigger)
        expect(guard).toHaveBeenCalledTimes(3)
        expect(push).not.toHaveBeenCalled()
        expect(publish).not.toHaveBeenCalled()
        expect(applicationState()).toEqual({ application: { selection: 'issue' } })
      } finally {
        window.removeEventListener('popstate', publish)
      }
    }
  )

  it.each(['navigator', 'component-navigator', 'properties'] as const)(
    'orders current-route selection behind a pending %s replacement',
    async (kind) => {
      const opening = openOverlay('navigator', trigger)
      const replacement = openOverlay(kind, trigger)
      expect(navigate(getCurrentLocation())).toBe(false)
      await opening
      await replacement
      await settle()
      expect(get(overlayStore)).toBe(kind === 'properties' ? kind : undefined)
      expect(history.state.hulyOverlay?.level).toBe(kind === 'properties' ? 1 : undefined)
    }
  )

  it('evaluates route equality after preceding destination intents finish', async () => {
    window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }))
    const original = getCurrentLocation()
    await openOverlay('navigator', trigger)
    navigate({ path: ['destination'] })
    navigate(original)
    await settle()
    expect(get(overlayStore)).toBeUndefined()
    expect(getLocation()).toEqual(original)
    await back()
    expect(getLocation().path).toEqual(['destination'])
    await back()
    expect(getLocation()).toEqual(original)
  })

  it('restores the external trigger when a replacement was opened inside a dialog', async () => {
    await openOverlay('navigator', trigger)
    const internal = document.createElement('button')
    document.body.append(internal)
    await openOverlay('component-navigator', internal)
    internal.focus()
    internal.remove()
    await closeOverlay()
    expect(document.activeElement).toBe(trigger)
  })

  it('honors an existing child popup close guard on Back and Escape', async () => {
    await openOverlay('properties', trigger)
    showPopup((() => {}) as unknown as AnyComponent, {})
    const popup = get(popupstore)[0]
    let allow = false
    popup.requestClose = () => {
      if (!allow) return false
      popup.close()
      return true
    }
    await back()
    expect(get(popupstore)).toHaveLength(1)
    expect(await closeOverlay()).toBe(false)
    expect(get(overlayStore)).toBe('properties')
    allow = true
    expect(await closeOverlay()).toBe(true)
    expect(get(popupstore)).toHaveLength(0)
    await back()
    expect(get(overlayStore)).toBeUndefined()
  })

  it('allows a confirmation popup to dismiss while the main close guard is pending', async () => {
    let allow = false
    await openOverlay('create', trigger, async () => {
      if (allow) return true
      return await new Promise<boolean>((resolve) => {
        showPopup((() => {}) as unknown as AnyComponent, {}, undefined, () => {
          resolve(false)
        })
      })
    })
    const closing = closeOverlay()
    await settle()
    expect(get(popupstore)).toHaveLength(1)
    await back()
    expect(await closing).toBe(false)
    expect(get(overlayStore)).toBe('create')
    expect(get(popupstore)).toHaveLength(0)
    allow = true
    expect(await closeOverlay()).toBe(true)
  })

  it('does not attach a delayed resource popup after its parent has closed', async () => {
    let resolveResource: (value: PluginModule<Resources>) => void = () => {}
    addLocation(
      'overlay-test' as Plugin,
      async () =>
        await new Promise<PluginModule<Resources>>((resolve) => {
          resolveResource = resolve
        })
    )
    await openOverlay('properties', trigger)
    showPopup('overlay-test:component:Selection' as AnyComponent, {})
    await closeOverlay()
    resolveResource({ default: async () => ({ component: { Selection: () => {} } }) })
    await settle()
    expect(get(popupstore)).toHaveLength(0)
    expect(get(overlayStore)).toBeUndefined()
  })

  it.each(['close', 'navigate', 'replace', 'back'])(
    'rejects arriving children while main %s is finalizing',
    async (action) => {
      let resolveResource: (value: PluginModule<Resources>) => void = () => {}
      const plugin = `overlay-finalizing-${action}`
      addLocation(
        plugin as Plugin,
        async () =>
          await new Promise<PluginModule<Resources>>((resolve) => {
            resolveResource = resolve
          })
      )
      await openOverlay('properties', trigger, async () => true)
      const component = (() => {}) as unknown as AnyComponent
      if (action === 'replace') showPopup(component, {})
      showPopup(`${plugin}:component:Selection` as AnyComponent, {})
      await Promise.resolve()
      const go = history.go.bind(history)
      let arrived = false
      jest.spyOn(history, 'go').mockImplementation((delta) => {
        if (!arrived && delta !== undefined && delta < 0) {
          arrived = true
          // Both a new synchronous popup and a previously loading resource arrive
          // after accepted closure, before the traversal's popstate completes.
          showPopup(component, {})
          resolveResource({ default: async () => ({ component: { Selection: () => {} } }) })
        }
        go(delta)
      })
      if (action === 'close') expect(await closeOverlay()).toBe(true)
      if (action === 'navigate') navigate({ path: ['destination'] })
      if (action === 'replace') await openOverlay('widget', trigger)
      if (action === 'back') await back()
      await settle()
      expect(arrived).toBe(true)
      expect(get(popupstore)).toHaveLength(0)
      expect(get(overlayStore)).toBe(action === 'replace' ? 'widget' : undefined)
      if (action === 'replace') {
        expect(history.state.hulyOverlay.level).toBe(1)
        // Admission resumes for the replacement owner.
        showPopup(component, {}).close()
        await settle()
        await back()
      }
      if (action === 'navigate') await back()
      expect(get(overlayStore)).toBeUndefined()
      expect(applicationState()).toEqual({ application: { selection: 'issue' } })
      expect(document.activeElement).toBe(trigger)
    }
  )

  it.each(['close', 'navigate', 'replace', 'back'])(
    'resumes child admission after a child refuses main %s',
    async (action) => {
      await openOverlay('properties', trigger, async () => true)
      showPopup((() => {}) as unknown as AnyComponent, {})
      const child = get(popupstore)[0]
      let allow = false
      child.requestClose = () => {
        if (!allow) return false
        child.close()
        return true
      }
      if (action === 'close') expect(await closeOverlay()).toBe(false)
      if (action === 'navigate') navigate({ path: ['destination'] })
      if (action === 'replace') await openOverlay('widget', trigger)
      if (action === 'back') {
        history.go(-2)
      }
      await settle()
      expect(get(overlayStore)).toBe('properties')
      expect(history.state.hulyOverlay.level).toBe(2)
      const later = showPopup((() => {}) as unknown as AnyComponent, {})
      await settle()
      expect(get(popupstore)).toHaveLength(2)
      expect(history.state.hulyOverlay.level).toBe(3)
      later.close()
      allow = true
      await settle()
      expect(await closeOverlay()).toBe(true)
      expect(await closeOverlay()).toBe(true)
      expect(get(popupstore)).toHaveLength(0)
      expect(applicationState()).toEqual({ application: { selection: 'issue' } })
    }
  )

  it.each([false, true])('restores a refusing child after multi-entry Back with main guard %s', async (guarded) => {
    history.replaceState({ application: { selection: 'previous' } }, '', '/previous')
    history.pushState({ application: { selection: 'issue' } }, '', '/issue?filter=open#details')
    await openOverlay('properties', trigger, guarded ? async () => true : undefined)
    showPopup((() => {}) as unknown as AnyComponent, {})
    const child = get(popupstore)[0]
    let allow = false
    child.requestClose = () => {
      if (!allow) return false
      child.close()
      return true
    }
    try {
      history.go(-3)
      await settle()
      expect(location.pathname).toBe('/issue')
      expect(history.state.hulyOverlay.level).toBe(2)
      expect(get(popupstore)).toHaveLength(1)
      expect(get(overlayStore)).toBe('properties')
    } finally {
      allow = true
    }
  })

  it.each(['unguarded', 'accepted', 'rejected', 'confirmation', 'nested-confirmation', 'repeated-back'])(
    'preserves the original multi-entry Back destination with %s closure',
    async (mode) => {
      const destinationState = { application: { selection: 'previous' } }
      history.replaceState(destinationState, '', '/previous?filter=kept#anchor')
      const destination = location.href
      history.pushState({ application: { selection: 'intermediate' } }, '', '/intermediate')
      history.pushState({ application: { selection: 'issue' } }, '', '/issue?filter=open#details')
      let allow = mode !== 'rejected'
      let needsConfirmation = mode.endsWith('confirmation')
      let pendingDecision = mode === 'repeated-back'
      let decide: (value: boolean) => void = () => {}
      const guard = jest.fn(async () => {
        if (needsConfirmation || pendingDecision) {
          if (needsConfirmation) showPopup((() => {}) as unknown as AnyComponent, {})
          needsConfirmation = false
          pendingDecision = false
          return await new Promise<boolean>((resolve) => {
            decide = resolve
          })
        }
        return allow
      })
      const published: Array<{ url: string, state: unknown }> = []
      const listener = (event: PopStateEvent): void => {
        published.push({ url: location.href, state: applicationState(event.state) })
      }
      const confirmationCount = mode === 'nested-confirmation' ? 2 : mode === 'confirmation' ? 1 : 0
      const destinationReached = (): boolean =>
        get(overlayStore) === undefined &&
        get(popupstore).length === 0 &&
        location.href === destination &&
        published.length === 1 &&
        document.activeElement === trigger
      const restored = (): boolean =>
        get(overlayStore) === 'create' &&
        location.pathname === '/issue' &&
        history.state.hulyOverlay?.level === confirmationCount + 1 &&
        get(popupstore).length === confirmationCount &&
        guard.mock.calls.length === 1 &&
        published.length === 0
      const go = jest.spyOn(history, 'go')
      const positiveMoves = (): number =>
        go.mock.calls.filter(([delta]) => delta !== undefined && delta > 0).length
      window.addEventListener('popstate', listener)
      try {
        await openOverlay('create', trigger, mode === 'unguarded' ? undefined : guard)
        if (mode === 'nested-confirmation') showPopup((() => {}) as unknown as AnyComponent, {})
        history.go(mode === 'nested-confirmation' ? -4 : -3)
        await waitFor('destination or restored overlay', () =>
          mode === 'unguarded' || mode === 'accepted' ? destinationReached() : restored()
        )
        if (mode === 'rejected') {
          expect(get(overlayStore)).toBe('create')
          expect(location.pathname).toBe('/issue')
          expect(history.state.hulyOverlay.level).toBe(1)
          expect(published).toEqual([])
          allow = true
          history.go(-3)
        }
        if (mode.endsWith('confirmation')) {
          expect(get(popupstore)).toHaveLength(mode === 'nested-confirmation' ? 2 : 1)
          expect(location.pathname).toBe('/issue')
          expect(published).toEqual([])
          // A confirmation can replace itself while the original Back is pending.
          const previousKey = history.state.hulyEntry.key
          closePopup()
          const replacement = showPopup((() => {}) as unknown as AnyComponent, {})
          await waitFor(
            'replacement popup entry',
            () =>
              get(popupstore).at(-1)?.id === replacement.id &&
              history.state.hulyEntry?.key !== undefined &&
              history.state.hulyEntry.key !== previousKey &&
              history.state.hulyOverlay?.level === confirmationCount + 1
          )
          expect(await closeOverlay()).toBe(true)
          decide(true)
        }
        if (mode === 'repeated-back') {
          const restores = positiveMoves()
          history.go(-3)
          await waitFor('second restoration', () => positiveMoves() > restores && restored())
          expect(get(overlayStore)).toBe('create')
          expect(location.pathname).toBe('/issue')
          expect(published).toEqual([])
          decide(true)
          expect(guard).toHaveBeenCalledTimes(1)
        }
        await waitFor('destination reached', destinationReached)
        if (mode === 'repeated-back') expect(guard).toHaveBeenCalledTimes(1)
        expect(get(overlayStore)).toBeUndefined()
        expect(get(popupstore)).toHaveLength(0)
        expect(location.href).toBe(destination)
        expect(applicationState()).toEqual(destinationState)
        expect(published).toEqual([{ url: destination, state: destinationState }])
        expect(document.activeElement).toBe(trigger)
      } finally {
        window.removeEventListener('popstate', listener)
        allow = true
        decide(true)
      }
    }
  )

  it('leaves deep links and ordinary popups without synthetic entries', async () => {
    const push = jest.spyOn(history, 'pushState')
    const go = jest.spyOn(history, 'go')
    expect(get(overlayStore)).toBeUndefined()
    expect(await closeOverlay()).toBe(false)
    showPopup((() => {}) as unknown as AnyComponent, {})
    closePopup()
    await settle()
    expect(push).not.toHaveBeenCalled()
    expect(go).not.toHaveBeenCalled()
  })
  it('dismisses More when selecting the current destination', async () => {
    await openOverlay('more', trigger)
    navigate(getCurrentLocation())
    await settle()
    expect(get(overlayStore)).toBeUndefined()
    expect(document.activeElement).toBe(trigger)
    expect(history.state.hulyOverlay).toBeUndefined()
  })
})
