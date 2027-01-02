// SPDX-License-Identifier: EPL-2.0
import { writable } from 'svelte/store'

const held = writable(false)
let holds = 0

export const compactChromeHeld = { subscribe: held.subscribe }

export function holdCompactChrome (_node?: HTMLElement): { destroy: () => void } {
  holds++
  held.set(true)
  return {
    destroy: () => {
      holds--
      held.set(holds > 0)
    }
  }
}

export function isCompactLayout (width: number, mobile: boolean, screen: Pick<Screen, 'width' | 'height'>): boolean {
  return width > 0 && (width <= 680 || (mobile && width <= 960 && Math.min(screen.width, screen.height) <= 480))
}

/**
 * The Workbench header and bottom navigation hide when scrolling down and return when scrolling back,
 * reaching the start of the content or changing the page.
 */
export interface ScrollChromeOptions {
  /** Distance in one direction before the chrome changes, so small finger jitter does nothing. */
  threshold?: number
  /** Near the start of the content the chrome always shows. */
  startZone?: number
  onChange: (hidden: boolean) => void
}

export interface ScrollChrome {
  /** Feed a scroll event and the direction of the current gesture. Pass zero for passive movement. */
  onScroll: (target: Element, direction?: -1 | 0 | 1) => void
  /** Restore the bars on a reverse gesture if a clamp already reached the start. */
  onReverseIntent: (target: Element) => void
  /** Show the chrome again, e.g. after navigation. */
  reset: () => void
  isHidden: () => boolean
}

export function createScrollChrome (options: ScrollChromeOptions): ScrollChrome {
  const threshold = options.threshold ?? 24
  const startZone = options.startZone ?? 48
  let positions = new WeakMap<Element, number>()
  const reversed = new WeakMap<Element, boolean>()
  let hidden = false
  let travel = 0
  let lastTarget: Element | undefined

  function set (value: boolean): void {
    travel = 0
    if (hidden === value) return
    hidden = value
    options.onChange(value)
  }

  function isReversed (target: Element): boolean {
    let value = reversed.get(target)
    if (value === undefined) {
      value = getComputedStyle(target).flexDirection === 'column-reverse'
      reversed.set(target, value)
    }
    return value
  }

  function reversedScrollStart (target: Element): number {
    return target.clientHeight - target.scrollHeight
  }

  return {
    onScroll: (target, direction) => {
      const top = target.scrollTop
      const previous = positions.get(target)
      positions.set(target, top)
      if (direction === 0) {
        if (target === lastTarget) travel = 0
        return
      }
      if (target !== lastTarget) {
        lastTarget = target
        travel = 0
      }
      if (previous === undefined) return
      const delta = top - previous
      // Horizontal scrolling (wide tables, tab strips) leaves the vertical position as it is.
      if (delta === 0) return
      // Layout changes can clamp the position against the current gesture.
      if (direction !== undefined && Math.sign(delta) !== direction) return
      // A reverse gesture at a chat's upper limit can run out of travel before the threshold.
      const reachedStart = isReversed(target) ? delta < 0 && top <= reversedScrollStart(target) : top <= startZone
      if (reachedStart) {
        set(false)
        return
      }
      travel = Math.sign(travel) === Math.sign(delta) ? travel + delta : delta
      if (travel >= threshold) set(true)
      else if (travel <= -threshold) set(false)
    },
    onReverseIntent: (target) => {
      if (!hidden || lastTarget === undefined || !lastTarget.contains(target)) return
      const start = isReversed(lastTarget) ? reversedScrollStart(lastTarget) : 0
      if (lastTarget.scrollHeight <= lastTarget.clientHeight || lastTarget.scrollTop <= start) {
        set(false)
      }
    },
    reset: () => {
      positions = new WeakMap<Element, number>()
      lastTarget = undefined
      set(false)
    },
    isHidden: () => hidden
  }
}
