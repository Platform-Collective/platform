// SPDX-License-Identifier: EPL-2.0
import { get } from 'svelte/store'
import { compactChromeHeld, holdCompactChrome, isCompactLayout } from '../compact-chrome'

test('keeps the compact chrome held until the last editor unmounts', () => {
  expect(get(compactChromeHeld)).toBe(false)
  const comment = holdCompactChrome()
  const thread = holdCompactChrome()
  expect(get(compactChromeHeld)).toBe(true)

  comment.destroy()
  expect(get(compactChromeHeld)).toBe(true)
  thread.destroy()
  expect(get(compactChromeHeld)).toBe(false)
})

test('uses layout width and the touch screen dimensions for compact mode', () => {
  const phone = { width: 390, height: 844 }
  expect(isCompactLayout(390, true, phone)).toBe(true)
  expect(isCompactLayout(844, true, { width: 844, height: 390 })).toBe(true)
  expect(isCompactLayout(844, false, phone)).toBe(false)
  expect(isCompactLayout(844, true, { width: 844, height: 768 })).toBe(false)
  expect(isCompactLayout(1440, false, { width: 1440, height: 900 })).toBe(false)
})
