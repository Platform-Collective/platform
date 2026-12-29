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
