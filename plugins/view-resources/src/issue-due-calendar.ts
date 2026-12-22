// SPDX-License-Identifier: EPL-2.0

import type { IssueDueCalendarRange, Ref } from '@hcengineering/core'
import type { IntlString } from '@hcengineering/platform'
import type { FilterMode } from '@hcengineering/view'
import view from './plugin'

export const issueDueChoices = ['overdue', 'today', 'tomorrow', 'nextThreeDays', 'thisWeek', 'nextWeek'] as const
export type IssueDueChoice = (typeof issueDueChoices)[number]

type IssueDueMode = readonly [Ref<FilterMode>, IntlString]

export const issueDueModes = {
  get overdue (): IssueDueMode {
    return [view.filter.FilterIssueDueOverdue, view.string.Overdue]
  },
  get today (): IssueDueMode {
    return [view.filter.FilterIssueDueToday, view.string.Today]
  },
  get tomorrow (): IssueDueMode {
    return [view.filter.FilterIssueDueTomorrow, view.string.DueTomorrow]
  },
  get nextThreeDays (): IssueDueMode {
    return [view.filter.FilterIssueDueNextThreeDays, view.string.DueNextThreeDays]
  },
  get thisWeek (): IssueDueMode {
    return [view.filter.FilterIssueDueThisWeek, view.string.ThisWeek]
  },
  get nextWeek (): IssueDueMode {
    return [view.filter.FilterIssueDueNextWeek, view.string.NextWeek]
  }
}

export function canExcludeIssueDueMode (mode: Ref<FilterMode>): boolean {
  return (
    mode === view.filter.FilterDateBetween ||
    mode === view.filter.FilterDateCustom ||
    issueDueChoices.some((choice) => issueDueModes[choice][0] === mode)
  )
}

export function issueDueCalendar (choice: IssueDueChoice, now: Date, firstDayOfWeek: number): IssueDueCalendarRange {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  const sinceWeekStart = (day.getDay() - firstDayOfWeek + 7) % 7
  const endOfWeek = 7 - sinceWeekStart
  const spans: Record<IssueDueChoice, [number | undefined, number]> = {
    overdue: [undefined, 0],
    today: [0, 1],
    tomorrow: [1, 2],
    nextThreeDays: [0, 3],
    thisWeek: [-sinceWeekStart, endOfWeek],
    nextWeek: [endOfWeek, endOfWeek + 7]
  }
  const [start, end] = spans[choice]
  function timeBoundary (offset: number): number {
    const boundary = new Date(day)
    boundary.setDate(day.getDate() + offset)
    return boundary.setHours(0, 0, 0, 0)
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

const storedDayPattern = /^\d{4}-\d{2}-\d{2}$/

export function readIssueDueDay (value: unknown): Date | undefined {
  const date =
    typeof value === 'string'
      ? new Date(storedDayPattern.test(value) ? `${value}T00:00:00` : value)
      : value instanceof Date || typeof value === 'number'
        ? new Date(value)
        : undefined
  if (date === undefined || !Number.isFinite(date.getTime())) return
  if (typeof value === 'string' && storedDayPattern.test(value) && formatIssueDueDay(date) !== value) return
  return date
}

export function formatIssueDueDay (day: Date): string {
  const year = String(day.getFullYear()).padStart(4, '0')
  const month = String(day.getMonth() + 1).padStart(2, '0')
  const date = String(day.getDate()).padStart(2, '0')
  return `${year}-${month}-${date}`
}

export function issueDueCustomRange (values: unknown[], exclude?: true): IssueDueCalendarRange[] {
  const first = readIssueDueDay(values[0])
  const last = readIssueDueDay(values[1] ?? values[0])
  if (first === undefined || last === undefined || values.length > 2) return []
  first.setHours(0, 0, 0, 0)
  last.setHours(0, 0, 0, 0)
  if (last < first) return []
  const dayStart = new Date(0).setUTCFullYear(first.getFullYear(), first.getMonth(), first.getDate())
  const dayEnd = new Date(0).setUTCFullYear(last.getFullYear(), last.getMonth(), last.getDate() + 1)
  last.setDate(last.getDate() + 1)
  last.setHours(0, 0, 0, 0)
  return [{ dayStart, dayEnd, timeStart: first.getTime(), timeEnd: last.getTime(), exclude }]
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
