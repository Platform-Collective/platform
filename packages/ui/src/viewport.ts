// SPDX-License-Identifier: EPL-2.0
import { writable } from 'svelte/store'
import type { Readable } from 'svelte/store'
import { deviceWidths } from './types'

/** Layout geometry stays stable while the visible viewport follows the keyboard and zoom. */
export interface ViewportState {
  layoutWidth: number
  layoutHeight: number
  visibleHeight: number
  offsetTop: number
  offsetLeft: number
  scale: number
  compact: boolean
}

const viewport = writable<ViewportState>({
  layoutWidth: 0,
  layoutHeight: 0,
  visibleHeight: 0,
  offsetTop: 0,
  offsetLeft: 0,
  scale: 1,
  compact: false
})

/** Shared geometry, populated by an active viewport observer. */
export const viewportStore: Readable<ViewportState> = { subscribe: viewport.subscribe }

interface ViewportObserver {
  consumers: number
  dispose: () => void
}

const observers = new WeakMap<Window, ViewportObserver>()
const TEXT_INPUT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number'])

function isEditingText (document: Document): boolean {
  let active = document.activeElement
  while (active?.shadowRoot?.activeElement != null) active = active.shadowRoot.activeElement
  if (active === null) return false
  const editable = active.closest('[contenteditable]')
  if (editable !== null && editable.getAttribute('contenteditable') !== 'false') return true
  if (active.tagName === 'TEXTAREA') return !(active as HTMLTextAreaElement).readOnly
  return (
    active.tagName === 'INPUT' &&
    TEXT_INPUT_TYPES.has((active as HTMLInputElement).type) &&
    !(active as HTMLInputElement).readOnly
  )
}

/** Observe layout and visible geometry; each consumer must dispose its observation. */
export function observeViewport (win: Window): () => void {
  let observer = observers.get(win)
  if (observer === undefined) {
    const visual = win.visualViewport
    const pointer = win.matchMedia?.('(any-pointer: coarse)')
    let layoutWidth = 0
    let layoutHeight = 0
    let keyboardResize = false

    const hasTouch = (): boolean => win.navigator.maxTouchPoints > 0 || pointer?.matches

    const publish = (): void => {
      const touch = hasTouch()
      viewport.set({
        layoutWidth,
        layoutHeight,
        visibleHeight: visual?.height ?? win.innerHeight,
        offsetTop: visual?.offsetTop ?? 0,
        offsetLeft: visual?.offsetLeft ?? 0,
        scale: visual?.scale ?? 1,
        compact:
          layoutWidth <= deviceWidths[1] || (touch && layoutWidth > layoutHeight && layoutHeight <= deviceWidths[0])
      })
    }

    const measure = (rotated = false): void => {
      const width = win.document.documentElement.clientWidth || win.innerWidth
      const height = win.document.documentElement.clientHeight || win.innerHeight
      if (!hasTouch() || rotated || width !== layoutWidth || height >= layoutHeight) {
        keyboardResize = false
        layoutHeight = height
      } else if (isEditingText(win.document) || keyboardResize) {
        // On touch devices, keep the baseline through blur and the keyboard closing animation.
        keyboardResize = true
      } else {
        layoutHeight = height
      }
      layoutWidth = width
      publish()
    }
    const resize = (): void => {
      measure()
    }
    const rotate = (): void => {
      measure(true)
    }
    win.addEventListener('resize', resize)
    win.addEventListener('orientationchange', rotate)
    visual?.addEventListener('resize', publish)
    visual?.addEventListener('scroll', publish)
    pointer?.addEventListener('change', resize)
    measure()
    observer = {
      consumers: 0,
      dispose: () => {
        win.removeEventListener('resize', resize)
        win.removeEventListener('orientationchange', rotate)
        visual?.removeEventListener('resize', publish)
        visual?.removeEventListener('scroll', publish)
        pointer?.removeEventListener('change', resize)
      }
    }
    observers.set(win, observer)
  }
  const current = observer
  current.consumers++
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    if (--current.consumers === 0) {
      current.dispose()
      observers.delete(win)
    }
  }
}
