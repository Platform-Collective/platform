// SPDX-License-Identifier: EPL-2.0

import type { DocumentQuery, IssueDueCalendarRange } from '@hcengineering/core'
import type { Issue } from '@hcengineering/tracker'

export const dueDatePresets = [
  'overdue',
  'today',
  'overdueAndToday',
  'next3Days',
  'thisWeek',
  'next7Days',
  'next14Days',
  'thisMonth',
  'undated'
] as const

export type DueDatePreset = (typeof dueDatePresets)[number]

interface PresetDueDateFilter {
  kind: DueDatePreset
}

interface RelativeDueDateFilter {
  kind: 'relative'
  from: number
  to: number
}

interface AbsoluteDueDateFilter {
  kind: 'absolute'
  from: string
  to: string
}

export type DueDateFilter = PresetDueDateFilter | RelativeDueDateFilter | AbsoluteDueDateFilter

function calendarDate (value: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return
  const day = Date.parse(`${value}T00:00:00Z`)
  if (Number.isFinite(day) && new Date(day).toISOString().slice(0, 10) === value) return day
}

export function parseDueDateFilter (value: string | null | undefined): DueDateFilter | undefined {
  if (value == null) return
  const preset = dueDatePresets.find((kind) => kind === value)
  if (preset !== undefined) return { kind: preset }

  const [kind, from, to, ...extra] = value.split(':')
  if (from === undefined || to === undefined || extra.length !== 0) return
  if (kind === 'absolute' && calendarDate(from) !== undefined && calendarDate(to) !== undefined && from <= to) {
    return { kind, from, to }
  }
  if (kind === 'relative' && /^-?\d+$/.test(from) && /^-?\d+$/.test(to)) {
    const first = Number(from)
    const last = Number(to)
    if (Number.isSafeInteger(first) && Number.isSafeInteger(last) && first <= last) {
      return { kind, from: first, to: last }
    }
  }
}

export function encodeDueDateFilter (filter: DueDateFilter): string {
  return filter.kind === 'absolute' || filter.kind === 'relative'
    ? `${filter.kind}:${filter.from}:${filter.to}`
    : filter.kind
}

export function filtersOverdueIssues (filter: DueDateFilter | undefined): boolean {
  return filter?.kind === 'overdue' || filter?.kind === 'overdueAndToday'
}

/** Store date-only bounds as UTC calendar midnights, and timed bounds as the user's local midnights. */
export function dueDateFilterQuery (filter: DueDateFilter, now: Date, firstDayOfWeek: number): DocumentQuery<Issue> {
  const { kind } = filter
  if (kind === 'undated') return { dueDate: null }

  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  const offset = (days: number): number => offsetUtcDay(today, days)
  const weekOffset = (now.getDay() - firstDayOfWeek + 7) % 7
  let start: number | undefined
  let end: number

  switch (kind) {
    case 'overdue':
      end = today
      break
    case 'overdueAndToday':
      end = offset(1)
      break
    case 'thisWeek':
      start = offset(-weekOffset)
      end = offset(7 - weekOffset)
      break
    case 'thisMonth':
      start = Date.UTC(now.getFullYear(), now.getMonth(), 1)
      end = Date.UTC(now.getFullYear(), now.getMonth() + 1, 1)
      break
    case 'absolute': {
      const first = calendarDate(filter.from)
      const last = calendarDate(filter.to)
      if (first === undefined || last === undefined || first > last) return { $issueDueCalendar: [] }
      start = first
      end = offsetUtcDay(last, 1)
      break
    }
    case 'relative':
      start = offset(filter.from)
      end = offset(filter.to + 1)
      break
    default: {
      const days = { today: 1, next3Days: 3, next7Days: 7, next14Days: 14 }
      start = today
      end = offset(days[kind])
    }
  }
  const timeEnd = localMidnight(end)
  const timeStart = start === undefined ? undefined : localMidnight(start)
  if (!Number.isFinite(timeEnd) || (start !== undefined && (!Number.isFinite(timeStart) || end <= start))) {
    return { $issueDueCalendar: [] }
  }
  const range: IssueDueCalendarRange = { dayStart: start, dayEnd: end, timeStart, timeEnd }
  return { $issueDueCalendar: [range] }
}

function offsetUtcDay (day: number, days: number): number {
  const date = new Date(day)
  return date.setUTCDate(date.getUTCDate() + days)
}

function localMidnight (day: number): number {
  const date = new Date(day)
  const local = new Date(0)
  local.setHours(0, 0, 0, 0)
  return local.setFullYear(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
}
