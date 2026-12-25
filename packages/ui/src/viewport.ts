// SPDX-License-Identifier: EPL-2.0
import { get } from 'svelte/store'
import type { Writable } from 'svelte/store'
import type { DeviceOptions } from './types'

interface ViewportState {
  visibleWidth: number
  visibleHeight: number
  offsetTop: number
  offsetLeft: number
  scale: number
  keyboardBaseline: number
}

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

/** Update shared device geometry and return a cleanup function. */
export function observeViewport (win: Window, deviceOptionsStore: Writable<DeviceOptions>): () => void {
  const visual = win.visualViewport
  const pointer = win.matchMedia?.('(any-pointer: coarse)')
  let layoutWidth = 0
  let layoutHeight = 0
  let keyboardResize = false

  const hasTouch = (): boolean => win.navigator.maxTouchPoints > 0 || (pointer?.matches ?? false)

  const publish = (): void => {
    const next: ViewportState = {
      visibleWidth: visual?.width ?? win.innerWidth,
      visibleHeight: visual?.height ?? win.innerHeight,
      offsetTop: visual?.offsetTop ?? 0,
      offsetLeft: visual?.offsetLeft ?? 0,
      scale: visual?.scale ?? 1,
      keyboardBaseline: layoutHeight
    }
    const current = get(deviceOptionsStore)
    if (
      current.visibleWidth === next.visibleWidth &&
      current.visibleHeight === next.visibleHeight &&
      current.offsetTop === next.offsetTop &&
      current.offsetLeft === next.offsetLeft &&
      current.scale === next.scale &&
      current.keyboardBaseline === next.keyboardBaseline
    ) {
      return
    }
    deviceOptionsStore.set({ ...current, ...next })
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
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    win.removeEventListener('resize', resize)
    win.removeEventListener('orientationchange', rotate)
    visual?.removeEventListener('resize', publish)
    visual?.removeEventListener('scroll', publish)
    pointer?.removeEventListener('change', resize)
  }
}
