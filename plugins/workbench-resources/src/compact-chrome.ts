// SPDX-License-Identifier: EPL-2.0

/**
 * Phone chrome that gives way to the content (Material "enterAlways", iOS/Safari bars): the workbench bar,
 * the list header and the bottom navigation hide while the content scrolls on and come back as soon as the
 * user scrolls back, reaches the start of the content or changes the page.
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
      // Scrolling back to the start of a top-anchored list always shows the chrome.
      if (!isReversed(target) && top <= startZone) {
        set(false)
        return
      }
      travel = Math.sign(travel) === Math.sign(delta) ? travel + delta : delta
      if (travel >= threshold) set(true)
      else if (travel <= -threshold) set(false)
    },
    onReverseIntent: (target) => {
      if (!hidden || lastTarget === undefined || !lastTarget.contains(target)) return
      if (
        lastTarget.scrollHeight <= lastTarget.clientHeight ||
        (!isReversed(lastTarget) && lastTarget.scrollTop <= 0)
      ) {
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
