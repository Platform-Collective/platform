// SPDX-License-Identifier: EPL-2.0

import type { Ref } from '@hcengineering/core'
import type { DocNotifyContext } from '@hcengineering/notification'
import { trackSelectedContext } from './rowSelection'

const rows = (...ids: string[]): Array<[Ref<DocNotifyContext>, []]> =>
  ids.map((id) => [id as Ref<DocNotifyContext>, []])

describe('trackSelectedContext', () => {
  test('follows the selected row when a newer context is inserted above it', () => {
    expect(trackSelectedContext(rows('a', 'b', 'c'), rows('n', 'a', 'b', 'c'), 2)).toBe(3)
    expect(trackSelectedContext(rows('a', 'b', 'c'), rows('n', 'a', 'b', 'c'), 0)).toBe(1)
  })

  test('follows the selected row when a row above it is removed', () => {
    expect(trackSelectedContext(rows('a', 'b', 'c'), rows('b', 'c'), 2)).toBe(1)
  })

  test('keeps the index when the rows did not move', () => {
    expect(trackSelectedContext(rows('a', 'b', 'c'), rows('a', 'b', 'c'), 1)).toBe(1)
  })

  test('keeps the index when the selected row is gone, where the following row moved up', () => {
    expect(trackSelectedContext(rows('a', 'b', 'c'), rows('a', 'c'), 1)).toBe(1)
    expect(trackSelectedContext(rows('a', 'b', 'c'), rows('a', 'b'), 2)).toBe(1)
  })

  test('tracks the fallback row through a second refresh', () => {
    const afterRemoval = rows('a', 'c')
    const fallback = trackSelectedContext(rows('a', 'b', 'c'), afterRemoval, 1)
    expect(trackSelectedContext(afterRemoval, rows('n', 'a', 'c'), fallback)).toBe(2)
  })

  test('starts on the first row of a list that was empty', () => {
    expect(trackSelectedContext([], rows('a', 'b'), 0)).toBe(0)
    expect(trackSelectedContext(rows('a'), [], 0)).toBe(0)
  })
})
