// SPDX-License-Identifier: EPL-2.0

import type { Doc } from '@hcengineering/core'
import type { Issue } from '@hcengineering/tracker'
import type { WorkloadHours, WorkloadRow, WorkloadShare, WorkloadWeek } from './calc'

const WEEK_MS = 7 * 86_400_000
/** Below this, a difference of hundredths of an hour is a fault of the floating-point arithmetic. */
const HUNDREDTH_EPSILON = 1e-6

/** Hours with two decimals, in Latin digits and without groups: the text reads as a number again. */
const plainHours = new Intl.NumberFormat('en-US', {
  useGrouping: false,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
})

/** What the list of a cell reads of an issue: the document the link leads to, its identifier and its title. */
export type WorkloadListIssue = Doc & Pick<Issue, 'identifier' | 'title'>

/** A cell that was activated: its row, its week and the element the list belongs to. */
export interface WorkloadOpenedCell {
  row: WorkloadRow
  /** Index of the week in the weeks of the result. */
  index: number
  element: HTMLElement
}

/** One line of the list of a cell. */
export interface WorkloadListEntry extends WorkloadShare {
  /**
   * The issue of the share as the query delivered it. Missing when the issue is not in the stock that was given:
   * the line has no identifier, no title and no link then, and keeps its hours.
   */
  doc?: WorkloadListIssue
}

/**
 * The issues behind the hours of a cell: one line per share, in the order of the cell. Identifier and title come
 * from `issues`, the stock the queries delivered; nothing is asked for. An `Issue` can be passed as it is.
 */
export function workloadList (cell: WorkloadHours, issues: readonly WorkloadListIssue[]): WorkloadListEntry[] {
  const delivered = new Map<string, WorkloadListIssue>()
  for (const issue of issues) delivered.set(issue._id, issue)
  return cell.shares.map((share) => {
    const doc = delivered.get(share.issue)
    return doc === undefined ? { ...share } : { ...share, doc }
  })
}

/** Monday of the week of a day, at 0:00 of the device. */
function mondayOf (day: Date): Date {
  const monday = new Date(day)
  monday.setHours(0, 0, 0, 0)
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7))
  return monday
}

/**
 * The week of `day` in whole weeks from the week of `today`: `0` when both lie in one week, negative when the week
 * of `day` lies before the week of `today`.
 */
export function workloadWeekOffset (today: Date, day: Date): number {
  return Math.round((mondayOf(day).getTime() - mondayOf(today).getTime()) / WEEK_MS)
}

function deviceLocale (): string {
  return new Intl.NumberFormat().resolvedOptions().locale
}

/** Hours as text: at most two decimals, none for whole hours. `12`, `4.44`, `0`. */
export function formatWorkloadHours (hours: number, locale: string = deviceLocale()): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(hours)
}

/** Hours in hundredths, rounded as `formatWorkloadHours` rounds them. */
function shownHundredths (hours: number): number {
  return Math.round(Number(plainHours.format(hours)) * 100)
}

/**
 * Hours to show on the lines of the list of a cell, in the order of the shares of the cell: the hours of each share
 * rounded to two decimals, as the sum of the cell is. The hundredths the lines are short of the rounded sum go to
 * the lines that lie nearest to their next hundredth, the first of them first. So the lines add up to the sum
 * exactly as both are written, and no line is off its hours by more than 0.01.
 */
export function workloadLineHours (shares: readonly number[], total: number): number[] {
  const exact = shares.map((share) => share * 100 + HUNDREDTH_EPSILON)
  const lines = exact.map((value) => Math.floor(value))
  // The lines nearest to their next hundredth come first.
  const nearest = exact
    .map((value, index) => ({ index, rest: value - Math.floor(value) }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index)
  const missing = shownHundredths(total) - lines.reduce((sum, line) => sum + line, 0)
  for (let count = 0; count < Math.abs(missing); count++) {
    const line = nearest[missing > 0 ? count : nearest.length - 1 - count]
    if (line === undefined) break
    lines[line.index] += Math.sign(missing)
  }
  return lines.map((line) => line / 100)
}

/**
 * A calendar day as text, like `Nov 30`. The day is the one at 0:00 UTC of `time`, as the weeks of the calculation
 * are. It gets its year when it is not in the year of `today`.
 */
export function formatWorkloadDay (time: number, today: Date, locale: string = deviceLocale()): string {
  const options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', timeZone: 'UTC' }
  if (new Date(time).getUTCFullYear() !== today.getFullYear()) options.year = 'numeric'
  return new Intl.DateTimeFormat(locale, options).format(time)
}

/** First and last day of a week as text, like `Nov 30 – Dec 6`. */
export function workloadWeekRange (week: WorkloadWeek, today: Date, locale: string = deviceLocale()): string {
  return `${formatWorkloadDay(week.start, today, locale)} – ${formatWorkloadDay(week.end, today, locale)}`
}
