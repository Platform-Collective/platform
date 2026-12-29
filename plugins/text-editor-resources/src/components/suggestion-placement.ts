// SPDX-License-Identifier: EPL-2.0
import { getSafeInsets } from '@hcengineering/ui'

export function getSuggestionStyle (
  rect: ClientRect,
  docWidth: number,
  docHeight: number,
  popupWidth: number,
  heightLimit: number
): string {
  const { top, right, bottom, left } = getSafeInsets()
  if (top === 0 && right === 0 && bottom === 0 && left === 0) {
    const below = docHeight - rect.bottom
    const vertical =
      rect.top < below
        ? `top: calc(${rect.bottom}px + .75rem); max-height: ${Math.min(heightLimit, below - 40)}px;`
        : `bottom: calc(${docHeight - rect.top}px + .75rem); max-height: ${Math.min(heightLimit, rect.top - 40)}px;`
    const horizontal = rect.left + popupWidth > docWidth - 16 ? 'right: 1rem;' : `left: ${rect.left}px;`
    return `${vertical} ${horizontal}`
  }

  const safeRight = docWidth - right
  const safeBottom = docHeight - bottom
  const safeWidth = Math.max(0, safeRight - left)
  const safeHeight = Math.max(0, safeBottom - top)
  const x = Math.max(left, Math.min(rect.left, safeRight - Math.min(popupWidth, safeWidth)))
  const above = Math.min(safeBottom, rect.top) - top
  const below = safeBottom - Math.max(top, rect.bottom)

  let vertical: string
  if (Math.max(above, below) <= 40) {
    vertical = `top: ${top}px; max-height: ${Math.min(heightLimit, safeHeight)}px;`
  } else if (below > above) {
    vertical = `top: max(${top}px, calc(${rect.bottom}px + .75rem)); max-height: ${Math.min(heightLimit, below - 40)}px;`
  } else {
    vertical =
      `bottom: max(${bottom}px, calc(${docHeight - rect.top}px + .75rem)); ` +
      `max-height: ${Math.min(heightLimit, above - 40)}px;`
  }
  return `position: fixed; left: ${x}px; --suggestion-safe-width: ${safeWidth}px; ${vertical}`
}
