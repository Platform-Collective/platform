// SPDX-License-Identifier: EPL-2.0
import type { PopupAlignment } from './types'

/** Unsafe screen edges as CSS lengths. They are zero unless the page covers a notch or a system bar. */
export const safeArea = {
  top: 'var(--safe-area-inset-top, env(safe-area-inset-top, 0px))',
  right: 'var(--safe-area-inset-right, env(safe-area-inset-right, 0px))',
  bottom: 'var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))',
  left: 'var(--safe-area-inset-left, env(safe-area-inset-left, 0px))'
}

/** The current unsafe edges in pixels, as `Root` applies them. Zero without an application root. */
export function getSafeInsets (): Record<keyof typeof safeArea, number> {
  const root = document.getElementById('ui-root')
  const style = root === null ? undefined : getComputedStyle(root)
  const pixels = (value?: string): number => {
    const parsed = parseFloat(value ?? '')
    return Number.isNaN(parsed) ? 0 : parsed
  }
  return {
    top: pixels(style?.paddingTop),
    right: pixels(style?.paddingRight),
    bottom: pixels(style?.paddingBottom),
    left: pixels(style?.paddingLeft)
  }
}

export interface SafeAreaStyle {
  margin?: string | number
  height?: string | number
  maxHeight?: string | number
  maxWidth?: string | number
}

function reduce (value: string | number | undefined, start: string, end: string): string | number | undefined {
  return typeof value === 'string' && value !== '' ? `calc(${value} - ${start} - ${end})` : value
}

/**
 * Keep an element with `position: fixed` inside the safe area when it is placed at the screen edges.
 * Anchored elements are fitted with `getSafeInsets` instead. Movable and content elements follow boxes
 * that are already inside and stay unchanged.
 */
export function fitSafeArea (
  element: PopupAlignment | undefined,
  hasContentPanel: boolean,
  props: Record<string, string | number>
): SafeAreaStyle {
  const { height, maxHeight, maxWidth } = props
  if ((element != null && typeof element !== 'string') || element === 'content' || element === 'movable') {
    return { height, maxHeight, maxWidth }
  }
  const { top, right, bottom, left } = safeArea
  const middle = element == null || element === 'center'
  const below = hasContentPanel && ['right', 'full', 'full-centered', 'middle'].includes(element ?? '')
  const marginTop = middle || element === 'top' ? `calc((${top} - ${bottom}) / 2)` : below ? '0px' : top
  const marginLeft = middle || element === 'top' || element === 'middle' ? `calc((${left} - ${right}) / 2)` : left
  return {
    margin: `${marginTop} ${right} ${bottom} ${marginLeft}`,
    height: reduce(height, top, bottom),
    maxHeight: reduce(maxHeight, top, bottom),
    maxWidth: reduce(maxWidth, left, right)
  }
}
