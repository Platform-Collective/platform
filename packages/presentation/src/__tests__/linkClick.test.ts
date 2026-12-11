// SPDX-License-Identifier: EPL-2.0

import { isNewTabClick } from '../linkClick'

// Synthetic gesture fields only; no DOM dispatch or browser default is exercised.
function click (
  init: Partial<Pick<MouseEvent, 'button' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>> = {}
): Pick<MouseEvent, 'button' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'> {
  return { button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...init }
}

describe('isNewTabClick', () => {
  it('ignores a plain left click', () => {
    expect(isNewTabClick(click())).toBe(false)
  })

  it('accepts Ctrl or Cmd + left click', () => {
    expect(isNewTabClick(click({ ctrlKey: true }))).toBe(true)
    expect(isNewTabClick(click({ metaKey: true }))).toBe(true)
  })

  it('accepts a middle click', () => {
    expect(isNewTabClick(click({ button: 1 }))).toBe(true)
  })

  it('ignores a right click', () => {
    expect(isNewTabClick(click({ button: 2 }))).toBe(false)
    expect(isNewTabClick(click({ button: 2, ctrlKey: true }))).toBe(false)
  })

  it('rejects Shift and Alt combinations for the new-tab gesture', () => {
    expect(isNewTabClick(click({ ctrlKey: true, shiftKey: true }))).toBe(false)
    expect(isNewTabClick(click({ metaKey: true, altKey: true }))).toBe(false)
    expect(isNewTabClick(click({ button: 1, shiftKey: true }))).toBe(false)
    expect(isNewTabClick(click({ shiftKey: true }))).toBe(false)
  })
})
