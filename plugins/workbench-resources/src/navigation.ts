// SPDX-License-Identifier: EPL-2.0
import type { OverlayKind } from '@hcengineering/ui'
import { closeOverlay, openOverlay, overlayStore, overlaySourceStore } from '@hcengineering/ui'
import { derived, get, writable } from 'svelte/store'
import type { Readable } from 'svelte/store'

export interface NavigatorState {
  visible: Readable<boolean>
  overlay: Readable<boolean>
  setLayout: (compact: boolean, floating: boolean) => Promise<void>
  setAvailable: (available: boolean) => Promise<void>
  toggle: (trigger: HTMLElement | null) => Promise<void>
  hide: () => void
}

/** Keep temporary navigation visibility separate from the desktop preference. */
export function createNavigatorState (
  kind: Extract<OverlayKind, 'navigator' | 'component-navigator'>,
  desktopVisible: boolean,
  compact: boolean,
  persist: (visible: boolean) => void
): NavigatorState {
  const owner = {}
  const layout = writable({ compact, floating: false, desktopVisible, floatingVisible: false, available: true })
  const activeOverlay = derived(
    [overlayStore, overlaySourceStore],
    ([overlay, source]) => overlay === kind && source === owner
  )
  const ownsOverlay = (): boolean => get(activeOverlay)
  const visible = derived(
    [layout, activeOverlay],
    ([state, active]) =>
      state.available && (active || (!state.compact && (state.floating ? state.floatingVisible : state.desktopVisible)))
  )
  const close = async (): Promise<void> => {
    while (ownsOverlay()) if (!(await closeOverlay())) break
  }
  return {
    visible,
    overlay: activeOverlay,
    setAvailable: async (available) => {
      if (get(layout).available === available) return
      layout.update((state) => ({ ...state, available, floatingVisible: false }))
      if (!available) await close()
    },
    setLayout: async (compact, floating) => {
      const previous = get(layout)
      if (previous.compact === compact && previous.floating === floating) return
      layout.set({ ...previous, compact, floating, floatingVisible: false })
      if (previous.compact && !compact) {
        await close()
      }
    },
    toggle: async (trigger) => {
      const state = get(layout)
      if (!state.available) return
      if (state.compact || ownsOverlay()) {
        if (ownsOverlay()) await closeOverlay()
        else {
          await openOverlay(kind, trigger, undefined, owner)
          if (!get(layout).available) await close()
        }
      } else if (state.floating) {
        layout.set({ ...state, floatingVisible: !state.floatingVisible })
      } else {
        const desktopVisible = !state.desktopVisible
        persist(desktopVisible)
        layout.set({ ...state, desktopVisible })
      }
    },
    hide: () => {
      layout.update((state) => ({ ...state, floatingVisible: false }))
    }
  }
}
