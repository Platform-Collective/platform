// SPDX-License-Identifier: EPL-2.0

import { moveCalendarDayPastWeekend, shiftCalendarDayByMonths } from '..'

describe('calendar day arithmetic', () => {
  it.each([
    ['2027-01-01', '2027-01-01'],
    ['2027-01-02', '2027-01-04'],
    ['2027-01-03', '2027-01-04']
  ])('moves %s to weekday %s', (day, expected) => {
    expect(moveCalendarDayPastWeekend(Date.parse(day))).toBe(Date.parse(expected))
  })

  it.each([
    ['2027-01-31', 1, '2027-02-28'],
    ['2028-01-31', 1, '2028-02-29'],
    ['2028-01-31', 2, '2028-03-31'],
    ['2028-01-31', -2, '2027-11-30']
  ])('moves %s by %d months to %s', (day, months, expected) => {
    expect(shiftCalendarDayByMonths(Date.parse(day), months)).toBe(Date.parse(expected))
  })
})
