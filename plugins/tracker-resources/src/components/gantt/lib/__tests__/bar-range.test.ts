//
// Copyright © 2026 Hardcore Engineering Inc.
// SPDX-License-Identifier: EPL-2.0
//

import { getGroupRanges, getIssueBarRange } from '../bar-range'

describe('getIssueBarRange', () => {
  it('uses persisted bounds unchanged when both dates are present', () => {
    expect(getIssueBarRange({ startDate: 10, dueDate: 20 })).toEqual({
      startDate: 10,
      dueDate: 20,
      hasInferredStart: false
    })
  })

  it('draws a due-date-only issue as one inclusive day', () => {
    const dueDate = Date.UTC(2026, 9, 19)
    expect(getIssueBarRange({ startDate: null, dueDate })).toEqual({
      startDate: dueDate,
      dueDate,
      hasInferredStart: true
    })
  })

  it.each([
    { startDate: null, dueDate: null },
    { startDate: Date.UTC(2026, 9, 18), dueDate: null }
  ])('keeps non-due-date schedules out of the bar layer', (dates) => {
    expect(getIssueBarRange(dates)).toBeNull()
  })
})

describe('getGroupRanges', () => {
  const row = (groupKey: string | undefined, startDate: number | null, dueDate: number | null): any => ({
    groupKey,
    issue: { startDate, dueDate }
  })

  it('extends a group with dated issues to a later deadline', () => {
    const ranges = getGroupRanges([row('a', 100, 200), row('a', null, 500)])
    expect(ranges.get('a')).toEqual({ start: 100, due: 500 })
  })

  it('extends a group with dated issues back to an earlier deadline', () => {
    expect(getGroupRanges([row('a', 300, 400), row('a', null, 100)]).get('a')).toEqual({ start: 100, due: 400 })
  })

  it('spans a group that only has deadlines', () => {
    expect(getGroupRanges([row('a', null, 500), row('a', null, 300)]).get('a')).toEqual({ start: 300, due: 500 })
  })

  it('keeps groups apart and skips headers, ungrouped rows and issues without a bar', () => {
    const header: any = { groupKey: 'a', issue: null }
    const ranges = getGroupRanges([header, row('a', 1, 2), row('b', 3, 4), row(undefined, 5, 6), row('c', 7, null)])
    expect(Array.from(ranges)).toEqual([
      ['a', { start: 1, due: 2 }],
      ['b', { start: 3, due: 4 }]
    ])
  })
})
