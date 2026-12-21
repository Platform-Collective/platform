// SPDX-License-Identifier: EPL-2.0

import type { IssueDueCalendarRange } from '@hcengineering/core'
import { dueDateFilterQuery, encodeDueDateFilter, parseDueDateFilter, type DueDateFilter } from '../issue-due-filter'
import { readIssueDueSelection, writeIssueDueSelection } from '../issueModes'

function range (filter: DueDateFilter, now: Date, weekStart = 1): IssueDueCalendarRange | undefined {
  return dueDateFilterQuery(filter, now, weekStart).$issueDueCalendar?.[0]
}

describe('tracker due-date ranges', () => {
  const sunday = new Date(2026, 10, 29, 23, 55)
  const midnight = new Date(2026, 10, 30)
  const today = Date.UTC(2026, 10, 29)

  it.each([
    ['overdue', undefined, today],
    ['today', today, Date.UTC(2026, 10, 30)],
    ['overdueAndToday', undefined, Date.UTC(2026, 10, 30)],
    ['next3Days', today, Date.UTC(2026, 11, 2)],
    ['next7Days', today, Date.UTC(2026, 11, 6)],
    ['next14Days', today, Date.UTC(2026, 11, 13)],
    ['thisMonth', Date.UTC(2026, 10, 1), Date.UTC(2026, 11, 1)]
  ] as const)('computes %s as a calendar range', (kind, dayStart, dayEnd) => {
    expect(range({ kind }, sunday)).toMatchObject({ dayStart, dayEnd })
  })

  it('uses the configured first weekday and rolls into the next calendar week', () => {
    expect(range({ kind: 'thisWeek' }, sunday, 1)).toMatchObject({
      dayStart: Date.UTC(2026, 10, 23),
      dayEnd: Date.UTC(2026, 10, 30)
    })
    expect(range({ kind: 'thisWeek' }, sunday, 0)).toMatchObject({
      dayStart: today,
      dayEnd: Date.UTC(2026, 11, 6)
    })
    expect(range({ kind: 'thisWeek' }, midnight, 1)).toMatchObject({
      dayStart: Date.UTC(2026, 10, 30),
      dayEnd: Date.UTC(2026, 11, 7)
    })
  })

  it('moves today into overdue exactly at local midnight', () => {
    const before = range({ kind: 'today' }, new Date(midnight.getTime() - 1))
    const overdue = range({ kind: 'overdue' }, midnight)
    const after = range({ kind: 'today' }, midnight)
    expect(overdue?.timeEnd).toBe(midnight.getTime())
    expect(before?.timeEnd).toBe(overdue?.timeEnd)
    expect(after?.timeStart).toBe(overdue?.timeEnd)
    expect(overdue?.dayEnd).toBe(Date.UTC(2026, 10, 30))
    expect(after?.dayStart).toBe(overdue?.dayEnd)
  })

  it.each([
    [2, 8],
    [2, 29],
    [9, 25],
    [10, 1]
  ])('uses the local midnight on each side of a DST boundary (%i/%i)', (month, day) => {
    const now = new Date(2026, month, day, 15)
    const expected = {
      dayStart: Date.UTC(2026, month, day),
      dayEnd: Date.UTC(2026, month, day + 1),
      timeStart: new Date(2026, month, day).getTime(),
      timeEnd: new Date(2026, month, day + 1).getTime()
    }
    expect(range({ kind: 'today' }, now)).toEqual(expected)
    expect(range({ kind: 'relative', from: 0, to: 0 }, now)).toEqual(expected)
  })

  it('includes the last date in an absolute range across the year boundary', () => {
    const filter = { kind: 'absolute', from: '2026-12-30', to: '2027-01-02' } as const
    expect(range(filter, sunday)).toEqual({
      dayStart: Date.UTC(2026, 11, 30),
      dayEnd: Date.UTC(2027, 0, 3),
      timeStart: new Date(2026, 11, 30).getTime(),
      timeEnd: new Date(2027, 0, 3).getTime()
    })
    expect(range(filter, midnight)).toEqual(range(filter, sunday))
  })

  it('uses the existing null-date predicate for undated issues', () => {
    expect(dueDateFilterQuery({ kind: 'undated' }, sunday, 1)).toEqual({ dueDate: null })
  })

  it.each([
    'absolute:2026-02-29:2026-03-01',
    'absolute:2026-12-02:2026-12-01',
    'relative::1',
    'relative:1.5:9',
    'relative:5:0',
    'relative:0:1:2',
    'relative:0:9007199254740992'
  ])('rejects invalid input %s', (value) => {
    expect(parseDueDateFilter(value)).toBeUndefined()
  })

  it('does not silently widen an out-of-bounds offset', () => {
    expect(dueDateFilterQuery({ kind: 'relative', from: 0, to: Number.MAX_SAFE_INTEGER }, sunday, 1)).toEqual({
      $issueDueCalendar: []
    })
  })

  it('restores a relative range from a saved location without changing the existing issue mode', () => {
    const selection: DueDateFilter = { kind: 'relative', from: -1, to: 3 }
    const query = writeIssueDueSelection({ mode: 'subscribed' }, selection)
    const savedLocation = JSON.stringify({ path: ['workbench', 'workspace', 'tracker'], query })
    const restored = readIssueDueSelection((JSON.parse(savedLocation) as { query: typeof query }).query)
    expect(query).toEqual({ mode: 'subscribed', issueDueRange: 'relative:-1:3' })
    expect(restored).toEqual(selection)
    if (restored === undefined) throw new Error('Expected the saved due date range')
    expect(range(restored, sunday)?.dayEnd).toBe(Date.UTC(2026, 11, 3))
    expect(range(restored, midnight)?.dayEnd).toBe(Date.UTC(2026, 11, 4))
    expect(encodeDueDateFilter(restored)).toBe('relative:-1:3')
    expect(writeIssueDueSelection(query, undefined)).toEqual({ mode: 'subscribed' })
  })
})
