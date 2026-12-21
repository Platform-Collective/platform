// SPDX-License-Identifier: EPL-2.0

import type { IssueDueCalendarRange } from '@hcengineering/core'
import view from './plugin'

export const issueDueChoices = ['overdue', 'today', 'tomorrow', 'nextThreeDays', 'thisWeek', 'nextWeek'] as const
export type IssueDueChoice = (typeof issueDueChoices)[number]

export const issueDueModes = {
  overdue: [view.filter.FilterIssueDueOverdue, view.string.Overdue],
  today: [view.filter.FilterIssueDueToday, view.string.Today],
  tomorrow: [view.filter.FilterIssueDueTomorrow, view.string.DueTomorrow],
  nextThreeDays: [view.filter.FilterIssueDueNextThreeDays, view.string.DueNextThreeDays],
  thisWeek: [view.filter.FilterIssueDueThisWeek, view.string.ThisWeek],
  nextWeek: [view.filter.FilterIssueDueNextWeek, view.string.NextWeek]
} as const

export function issueDueCalendar (choice: IssueDueChoice, now: Date, firstDayOfWeek: number): IssueDueCalendarRange {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  const sinceWeekStart = (day.getDay() - firstDayOfWeek + 7) % 7
  const endOfWeek = 7 - sinceWeekStart
  const spans: Record<IssueDueChoice, [number | undefined, number]> = {
    overdue: [undefined, 0],
    today: [0, 1],
    tomorrow: [1, 2],
    nextThreeDays: [undefined, 4],
    thisWeek: [-sinceWeekStart, endOfWeek],
    nextWeek: [undefined, endOfWeek + 7]
  }
  const [start, end] = spans[choice]
  function timeBoundary (offset: number): number {
    const boundary = new Date(day)
    boundary.setDate(day.getDate() + offset)
    return boundary.getTime()
  }
  function dayBoundary (offset: number): number {
    return Date.UTC(day.getFullYear(), day.getMonth(), day.getDate() + offset)
  }
  return {
    dayStart: start === undefined ? undefined : dayBoundary(start),
    dayEnd: dayBoundary(end),
    timeStart: start === undefined ? undefined : timeBoundary(start),
    timeEnd: timeBoundary(end)
  }
}

/** Refresh only when the local day changes, including after a suspended tab returns. */
export function watchIssueDueDay (onChange: (now: Date) => void): () => void {
  let timer: ReturnType<typeof setTimeout>
  let date = new Date().toDateString()
  function refresh (): void {
    clearTimeout(timer)
    const now = new Date()
    if (now.toDateString() !== date) {
      date = now.toDateString()
      onChange(now)
    }
    timer = setTimeout(refresh, new Date(now).setHours(24, 0, 0, 0) - now.getTime())
  }
  refresh()
  window.addEventListener('focus', refresh)
  document.addEventListener('visibilitychange', refresh)
  return () => {
    clearTimeout(timer)
    window.removeEventListener('focus', refresh)
    document.removeEventListener('visibilitychange', refresh)
  }
}
