// SPDX-License-Identifier: EPL-2.0

interface Size {
  width: number
  height: number
}

type Edges = Record<'top' | 'right' | 'bottom' | 'left', number>

export interface SubmenuPlacement {
  top: string
  right: string
  bottom: string
  left: string
  maxHeight: string
  direction: { vertical: 'top' | 'bottom', horizontal: 'left' | 'right' | 'inside' }
}

/** A submenu covers the edge of the entry it belongs to. */
const OVERLAP = 4

/**
 * Place a submenu beside its entry. Without unsafe edges, the popup and the tooltip variant keep
 * their own rules. With them, the submenu opens to the right and downwards if it fits, else to the
 * other side, and else moves into the safe area, where `maxHeight` limits it.
 */
export function placeSubmenu (
  variant: 'popup' | 'tooltip',
  anchor: Edges,
  { width, height }: Size,
  page: Size,
  insets: Edges
): SubmenuPlacement {
  const area = {
    top: insets.top,
    right: page.width - insets.right,
    bottom: page.height - insets.bottom,
    left: insets.left
  }
  const result: SubmenuPlacement = {
    top: '',
    right: '',
    bottom: '',
    left: '',
    maxHeight: '',
    direction: { vertical: 'bottom', horizontal: 'right' }
  }
  const safe = Object.values(insets).some((inset) => inset > 0)
  const popup = variant === 'popup'
  const left = anchor.right - OVERLAP
  const top = anchor.top - OVERLAP

  const fitsRight = safe
    ? left >= area.left && left + width <= area.right
    : page.width - anchor.right - width - (popup ? 12 : 16) > 0
  const fitsLeft = safe
    ? anchor.left + OVERLAP <= area.right && anchor.left + OVERLAP - width >= area.left
    : anchor.left > page.width - (popup ? anchor.left : anchor.right)
  if (fitsRight || (!fitsLeft && !safe && !popup)) {
    result.left = `${left}px`
  } else if (fitsLeft) {
    result.right = `${page.width - anchor.left - OVERLAP}px`
    result.direction.horizontal = 'left'
  } else {
    if (safe) result.left = `${Math.max(area.left, Math.min(left, area.right - width))}px`
    else result.right = '1rem'
    result.direction.horizontal = 'inside'
  }

  const fitsBelow = safe
    ? top >= area.top && top + height <= area.bottom
    : page.height - anchor.top - height - (popup ? 20 : 16) > 0
  const fitsAbove = safe
    ? anchor.bottom + OVERLAP <= area.bottom && anchor.bottom + OVERLAP - height >= area.top
    : anchor.bottom > (popup ? height + 20 : page.height - anchor.top)
  if (fitsBelow || (!fitsAbove && !safe)) {
    result.top = `${top}px`
  } else if (fitsAbove) {
    result.bottom = `${page.height - anchor.bottom - OVERLAP}px`
    result.direction.vertical = 'top'
  } else {
    result.top = `${Math.max(area.top, Math.min(top, area.bottom - height))}px`
    result.maxHeight = `${area.bottom - area.top}px`
  }
  return result
}
