// SPDX-License-Identifier: EPL-2.0
import { placeSubmenu } from '../placement'

const none = { top: 0, right: 0, bottom: 0, left: 0 }

/** The rules both submenus had before unsafe edges were taken into account. */
function previous (
  variant: 'popup' | 'tooltip',
  rect: typeof none,
  width: number,
  height: number,
  w: number,
  h: number
): string[] {
  let dirH: string
  let dirV: string
  if (variant === 'popup') {
    dirH = w - rect.right - width - 12 > 0 ? 'right' : rect.left > w - rect.left ? 'left' : 'inside'
    dirV = h - rect.top - height - 20 > 0 ? 'bottom' : rect.bottom > height + 20 ? 'top' : 'bottom'
  } else {
    dirH = w - rect.right - width - 16 > 0 ? 'right' : rect.left > w - rect.right ? 'left' : 'right'
    dirV = h - rect.top - height - 16 > 0 ? 'bottom' : rect.bottom > h - rect.top ? 'top' : 'bottom'
  }
  return [
    dirV === 'bottom' ? `${rect.top - 4}px` : '',
    dirH === 'left' ? `${w - rect.left - 4}px` : dirH === 'inside' ? '1rem' : '',
    dirV === 'top' ? `${h - rect.bottom - 4}px` : '',
    dirH === 'right' ? `${rect.right - 4}px` : '',
    dirV,
    dirH
  ]
}

function* grid (
  width: number,
  height: number
): Generator<{ rect: typeof none, size: { width: number, height: number } }> {
  const steps = (limit: number, step: number): number[] => {
    return Array.from({ length: Math.ceil(limit / step) + 1 }, (_, i) => i * step - 7)
  }
  for (const left of steps(width, 67)) {
    for (const top of steps(height, 41)) {
      for (const [entryWidth, entryHeight] of [
        [100, 30],
        [310, 36]
      ]) {
        const rect = { left, top, right: left + entryWidth, bottom: top + entryHeight }
        for (const w of [90, 200, 420]) {
          for (const h of [60, 300, 480, 900]) yield { rect, size: { width: w, height: h } }
        }
      }
    }
  }
}

const pages = [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 1440, height: 900 }
]

describe('submenu placement', () => {
  it.each(['popup', 'tooltip'] as const)('keeps every previous %s position without unsafe edges', (variant) => {
    let cases = 0
    const changed: unknown[] = []
    for (const page of pages) {
      for (const { rect, size } of grid(page.width, page.height)) {
        const { top, right, bottom, left, maxHeight, direction } = placeSubmenu(variant, rect, size, page, none)
        const now = [top, right, bottom, left, direction.vertical, direction.horizontal]
        const before = previous(variant, rect, size.width, size.height, page.width, page.height)
        if (maxHeight !== '' || now.some((value, i) => value !== before[i])) {
          changed.push({ page, rect, size, now, before })
        }
        cases++
      }
    }
    expect(changed).toEqual([])
    expect(cases).toBeGreaterThan(10000)
  })

  it.each(['popup', 'tooltip'] as const)('keeps every %s inside the safe area', (variant) => {
    const outside: unknown[] = []
    for (const page of pages) {
      const insets =
        page.width < page.height
          ? { top: 47, right: 0, bottom: 34, left: 0 }
          : { top: 0, right: 47, bottom: 21, left: 47 }
      for (const { rect, size } of grid(page.width, page.height)) {
        const placed = placeSubmenu(variant, rect, size, page, insets)
        const height = placed.maxHeight === '' ? size.height : Math.min(size.height, parseFloat(placed.maxHeight))
        const top = placed.top !== '' ? parseFloat(placed.top) : page.height - parseFloat(placed.bottom) - height
        const left = placed.left !== '' ? parseFloat(placed.left) : page.width - parseFloat(placed.right) - size.width
        const wide = size.width > page.width - insets.left - insets.right
        if (
          top < insets.top ||
          top + height > page.height - insets.bottom ||
          left < insets.left ||
          (!wide && left + size.width > page.width - insets.right)
        ) {
          outside.push({ page, rect, size, placed })
        }
      }
    }
    expect(outside).toEqual([])
  })

  it('limits the height when neither side has enough room', () => {
    const insets = { top: 0, right: 47, bottom: 21, left: 47 }
    const rect = { left: 60, top: 90, right: 160, bottom: 120 }
    const place = (height: number): unknown =>
      placeSubmenu('tooltip', rect, { width: 200, height }, { width: 844, height: 390 }, insets)
    expect(place(300)).toMatchObject({ top: '69px', bottom: '', maxHeight: '369px' })
    expect(place(500)).toMatchObject({ top: '0px', bottom: '', maxHeight: '369px' })
    // The limited height is measured on the next update and must not change the result.
    expect(place(369)).toEqual(place(500))
  })
})
