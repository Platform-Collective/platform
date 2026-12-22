// SPDX-License-Identifier: EPL-2.0

import { calendarDay, convertToDay, getDayEnd, isDayValue } from '@hcengineering/core'

export interface IssueCalendarDates {
  startDate?: number | null
  dueDate?: number | null
}

export interface IssueCalendarRange {
  start: number
  end: number
}

export interface IssueCalendarDateUpdate {
  dueDate: number
  startDate?: number
}

function isValidDate (value: number | null | undefined): value is number {
  return value != null && Number.isFinite(new Date(value).getTime())
}

function startOfDay (value: number): number {
  return new Date(value).setHours(0, 0, 0, 0)
}

/** Inclusive local-day range, matching the shared due-date editor and month grid. */
export function getIssueCalendarRange (issue: IssueCalendarDates): IssueCalendarRange | undefined {
  if (!isValidDate(issue.dueDate)) return undefined
  const end = calendarDay(issue.dueDate).setHours(0, 0, 0, 0)
  const start = isValidDate(issue.startDate) ? Math.min(calendarDay(issue.startDate).setHours(0, 0, 0, 0), end) : end
  return { start, end }
}

/** Whether an issue is visible on a day; a due date is required. */
export function isIssueOnCalendarDay (issue: IssueCalendarDates, date: Date): boolean {
  const range = getIssueCalendarRange(issue)
  const day = startOfDay(date.getTime())
  return range !== undefined && day >= range.start && day <= range.end
}

function dayNumber (date: Date): number {
  const midnight = new Date(0)
  midnight.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate())
  return midnight.getTime() / 86400000
}

function shiftDate (value: number, days: number): number {
  if (isDayValue(value)) {
    const date = calendarDay(value)
    date.setDate(date.getDate() + days)
    return convertToDay(date).getTime()
  }
  const original = new Date(value)
  const shifted = new Date(value)
  shifted.setDate(shifted.getDate() + days)
  if (
    dayNumber(shifted) !== dayNumber(original) + days ||
    shifted.getHours() !== original.getHours() ||
    shifted.getMinutes() !== original.getMinutes()
  ) {
    throw new Error('The calendar move cannot preserve the date and time')
  }
  return shifted.getTime()
}

/** Move the due date to a local day, preserving both local times and the number of calendar days between them. */
export function moveIssueToCalendarDay (issue: IssueCalendarDates, date: Date): IssueCalendarDateUpdate | undefined {
  if (!isValidDate(issue.dueDate) || !Number.isFinite(date.getTime())) return undefined
  const days = dayNumber(date) - dayNumber(calendarDay(issue.dueDate))
  if (days === 0) return undefined
  const dueDate = shiftDate(issue.dueDate, days)
  const startDate = isValidDate(issue.startDate) ? shiftDate(issue.startDate, days) : undefined
  return { dueDate, ...(startDate !== undefined ? { startDate } : {}) }
}

/** Navigate from the first day to avoid overflowing short months. */
export function moveCalendarMonth (date: Date, delta: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + delta, 1)
}

/** Local-midnight bounds [start, end) that cover every cell of the six-week month grid. */
export function getCalendarQueryWindow (date: Date): IssueCalendarRange {
  const year = date.getFullYear()
  const month = date.getMonth()
  return { start: new Date(year, month, 1 - 7).getTime(), end: new Date(year, month, 1 + 42).getTime() }
}

/** Include stored date-only values that lie past the grid's last local midnight. */
export function getDueDateLoadRange (window: IssueCalendarRange): IssueCalendarRange {
  return {
    start: Math.min(window.start, convertToDay(new Date(window.start)).getTime()),
    end: getDayEnd(window.end - 1) + 1
  }
}

/** Key of the local day that contains `date`, as used by {@link groupIssuesByCalendarDay}. */
export function getCalendarDayKey (date: Date): number {
  return startOfDay(date.getTime())
}

/**
 * Issues per local day inside `window`, keyed by {@link getCalendarDayKey}. Built once per issue list so
 * the grid cells do not each filter the whole list. Ranges are clipped to the window; order is kept.
 */
export function groupIssuesByCalendarDay<T extends IssueCalendarDates> (
  issues: readonly T[],
  window: IssueCalendarRange
): Map<number, T[]> {
  const result = new Map<number, T[]>()
  for (const issue of issues) {
    const range = getIssueCalendarRange(issue)
    if (range === undefined) continue
    // Step on a noon anchor and key each day by its own start: where DST begins at midnight, that day starts
    // at 01:00, and stepping from it would otherwise keep 01:00 for the following days.
    const cursor = new Date(Math.max(range.start, startOfDay(window.start)))
    cursor.setHours(12, 0, 0, 0)
    let key = startOfDay(cursor.getTime())
    while (key <= range.end && key < window.end) {
      const list = result.get(key)
      if (list === undefined) result.set(key, [issue])
      else list.push(issue)
      cursor.setDate(cursor.getDate() + 1)
      key = startOfDay(cursor.getTime())
    }
  }
  return result
}
