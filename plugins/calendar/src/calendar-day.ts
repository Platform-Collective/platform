// SPDX-License-Identifier: EPL-2.0

const DAY_MS = 86_400_000

/**
 * Move a calendar day encoded as UTC midnight to the first weekday on or after it.
 * @public
 */
export function moveCalendarDayPastWeekend (day: number): number {
  const weekday = new Date(day).getUTCDay()
  if (weekday === 6) return day + 2 * DAY_MS
  if (weekday === 0) return day + DAY_MS
  return day
}

/**
 * Move a calendar day encoded as UTC midnight by whole months, clamping to the destination month's last day.
 * Pass the original day for every occurrence to avoid drifting after a short month.
 * @public
 */
export function shiftCalendarDayByMonths (day: number, months: number): number {
  const date = new Date(day)
  const dayOfMonth = date.getUTCDate()
  date.setUTCDate(1)
  date.setUTCMonth(date.getUTCMonth() + months + 1, 0)
  date.setUTCDate(Math.min(dayOfMonth, date.getUTCDate()))
  return date.getTime()
}
