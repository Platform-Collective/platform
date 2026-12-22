// SPDX-License-Identifier: EPL-2.0

import { type Ref, type Status, type Timestamp } from '@hcengineering/core'
import type { Person } from '@hcengineering/contact'
import { isoWeekNumber, utcMidnight, type WorkingCalendar } from '@hcengineering/gantt'
import task from '@hcengineering/task'
import type { Issue, IssueParentInfo, IssueStatus, WorkingDaysConfig } from '@hcengineering/tracker'

const DAY_MS = 86_400_000
const WEEK_MS = 7 * DAY_MS
/** Position of Thursday in a week that starts on Monday. */
const THURSDAY = 3
/** Days of one week minus the first one. */
const LAST_DAY_OF_WEEK = 6
const WEEK_DAYS = 7
/** 5 January 1970. */
const FIRST_MONDAY = 4 * DAY_MS
const HOURS_PER_DAY_MAX = 24

/** Weeks of the result when the caller does not choose a number. */
const DEFAULT_WEEKS = 6

/** Monday to Friday, bit 0 is Monday (see `WorkingCalendar.weekdayMask`); for a project without working days. */
const DEFAULT_WEEKDAY_MASK = 0b0011111

/** Hours of one working day for a project without `hoursPerDay`. */
const DEFAULT_HOURS_PER_DAY = 8

/** Difference in hours below this counts as none when a load is compared with the capacity. */
const HOUR_EPSILON = 1e-6

/** `normal`: the planned hours reach at most the capacity. `overloaded`: they are above it. */
export type WorkloadLevel = 'normal' | 'overloaded'

/** Working days and holidays of the projects in view, with the length of a working day. */
export interface WorkloadCalendar extends WorkingCalendar {
  /** Hours of one working day. */
  hoursPerDay: number
}

/** Calendar settings of one project and the public holidays that apply to it. */
export interface WorkloadProjectCalendar {
  /** Working days of the project. Not set means Monday to Friday. */
  workingDaysConfig?: WorkingDaysConfig | null
  /** Hours of one working day in the project. Not set or outside (0, 24] means 8. */
  hoursPerDay?: number | null
  /** Public holidays of the holiday department of the project including its ancestors, as UTC midnight. */
  holidays: readonly number[]
}

/** The part of an issue the calculation reads. An `Issue` can be passed as it is. */
export interface WorkloadIssue {
  _id: Ref<Issue>
  status: Ref<IssueStatus>
  /** Person responsible for the issue; nobody when missing. */
  assignee?: Ref<Person> | null
  estimation: number
  reportedTime: number
  startDate?: Timestamp | null
  dueDate?: Timestamp | null
  /** Issues above this one. An issue above an open one with hours does not count itself. */
  parents?: readonly IssueParentInfo[]
}

export interface WorkloadOptions {
  /** The week of the local day of this instant is the current week. */
  now: Timestamp
  /** Known statuses by id. An issue counts while the category of its status is neither "won" nor "lost". */
  statuses: ReadonlyMap<Ref<IssueStatus>, Pick<Status, 'category'>>
  /** Time zone (IANA name) the days are counted in. The zone of the device when missing. */
  timeZone?: string
  /** First week of the result, in weeks from the current week; negative before it. 0 when missing. */
  offset?: number
  /** Number of weeks of the result. 6 when missing. */
  weeks?: number
}

export interface WorkloadWeek {
  /** First day of the week (Monday), as UTC midnight of that calendar day. */
  start: number
  /** Last day of the week (Sunday), as UTC midnight of that calendar day. */
  end: number
  /** Year the week belongs to by ISO 8601: the year of its Thursday. */
  year: number
  /** Week number by ISO 8601, from 1 to 53. */
  week: number
  /** Working days of the week times the hours of a day. Holidays reduce it. */
  capacityHours: number
}

/** The hours one issue brings into the planned hours of a week. */
export interface WorkloadShare {
  issue: Ref<Issue>
  hours: number
}

export interface WorkloadHours {
  plannedHours: number
  /**
   * The issues that bring the planned hours, each of them once, with their part of them. Their hours add up to
   * `plannedHours`. They are in the order in which the calculation gets the issues.
   */
  shares: WorkloadShare[]
}

/** One week of one person. */
export interface WorkloadCell extends WorkloadHours {
  /** Level of the planned hours against the capacity of the week. */
  level: WorkloadLevel
}

/** One person. */
export interface WorkloadRow {
  assignee: Ref<Person>
  cells: WorkloadCell[]
}

export interface WorkloadResult {
  weeks: WorkloadWeek[]
  /** Index of the current week in {@link WorkloadResult.weeks}, `-1` when the result does not have it. */
  currentWeek: number
  /** One row per person responsible for an open issue, in the order of the person ids. */
  rows: WorkloadRow[]
}

/**
 * Calendar of the calculation. Exactly one project brings its own working days, its hours per day and its holidays.
 * With several projects, or none, the calendar is Monday to Friday with 8 hours and the holidays of the root
 * department.
 */
export function resolveWorkloadCalendar (
  projects: readonly WorkloadProjectCalendar[],
  rootHolidays: readonly number[] = []
): WorkloadCalendar {
  const project = projects.length === 1 ? projects[0] : undefined
  const hoursPerDay = project?.hoursPerDay
  return {
    weekdayMask: project?.workingDaysConfig?.weekdayMask ?? DEFAULT_WEEKDAY_MASK,
    hoursPerDay:
      hoursPerDay !== null && hoursPerDay !== undefined && hoursPerDay > 0 && hoursPerDay <= HOURS_PER_DAY_MAX
        ? hoursPerDay
        : DEFAULT_HOURS_PER_DAY,
    holidays: [...(project?.holidays ?? rootHolidays)]
  }
}

/** Level of a week: `overloaded` when the planned hours are above the capacity, otherwise `normal`. */
export function workloadLevel (plannedHours: number, capacityHours: number): WorkloadLevel {
  if (plannedHours <= 0) return 'normal'
  return plannedHours - capacityHours > HOUR_EPSILON ? 'overloaded' : 'normal'
}

const dayFormatters = new Map<string, Intl.DateTimeFormat>()

/** The local day of an instant in the time zone, as UTC midnight of that calendar day. */
function localDay (time: Timestamp, timeZone: string | undefined): number {
  const date = new Date(time)
  if (timeZone === undefined) return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
  let formatter = dayFormatters.get(timeZone)
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' })
    dayFormatters.set(timeZone, formatter)
  }
  const parts: Record<string, number> = {}
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value)
  }
  return Date.UTC(parts.year, parts.month - 1, parts.day)
}

/**
 * Calendar day of a date field, as UTC midnight of that day; missing when the issue has no such date.
 *
 * The Gantt stores the days of a bar as 0:00 UTC and shows them as this day, so they are this day in every time
 * zone. Any other timestamp, also a date of the date picker, has the day it falls on in the time zone.
 */
function dateDay (time: Timestamp | null | undefined, timeZone: string | undefined): number | undefined {
  if (time === null || time === undefined) return undefined
  return time % DAY_MS === 0 ? time : localDay(time, timeZone)
}

/** Monday of the week of a calendar day. */
function weekStart (day: number): number {
  return day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS
}

/** Hours still to do: estimation minus reported time, never below 0. */
function remainingHours (issue: WorkloadIssue): number {
  const remaining = issue.estimation - issue.reportedTime
  return remaining > 0 ? remaining : 0
}

/** An issue is closed when the category of its status is "won" or "lost". A status not known here leaves it open. */
function isClosed (issue: WorkloadIssue, statuses: WorkloadOptions['statuses']): boolean {
  const category = statuses.get(issue.status)?.category
  return category === task.statusCategory.Won || category === task.statusCategory.Lost
}

function compareIds (a: string, b: string): number {
  if (a === b) return 0
  return a < b ? -1 : 1
}

/** The number of working days from one calendar day to another, both included. */
type WorkingDays = (from: number, to: number) => number

/**
 * Counts working days without a walk over the days between, so that a long range costs as much as a short one. The
 * week days and the holidays are prepared once for all issues.
 */
function workingDaysOf (calendar: WorkloadCalendar): WorkingDays {
  /** Working days of a week before its day 0 (Monday), 1, ... and 7, without regard to holidays. */
  const before = [0]
  for (let weekday = 0; weekday < WEEK_DAYS; weekday++) {
    before.push(before[weekday] + ((calendar.weekdayMask >> weekday) & 1))
  }
  const weekday = (day: number): number => (day - weekStart(day)) / DAY_MS
  // A holiday on a day that is free anyway takes no working day.
  const holidays = [...new Set(calendar.holidays.map(utcMidnight))]
    .filter((day) => before[weekday(day) + 1] > before[weekday(day)])
    .sort((a, b) => a - b)

  /** Working days before a day, counted from a fixed Monday. */
  function until (day: number): number {
    const monday = weekStart(day)
    let low = 0
    let high = holidays.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (holidays[middle] < day) low = middle + 1
      else high = middle
    }
    return ((monday - FIRST_MONDAY) / WEEK_MS) * before[WEEK_DAYS] + before[(day - monday) / DAY_MS] - low
  }
  return (from, to) => until(to + DAY_MS) - until(from)
}

/** The issues that bring hours into each week of a row, by id. */
type WeekShares = Array<Map<Ref<Issue>, WorkloadShare>>

/**
 * Puts the hours an issue brings into a week. An issue is listed once in a week: what it brings again is added to
 * its share.
 */
function addShare (shares: Map<Ref<Issue>, WorkloadShare>, issue: Ref<Issue>, hours: number): void {
  const share = shares.get(issue)
  if (share === undefined) {
    shares.set(issue, { issue, hours })
  } else {
    share.hours += hours
  }
}

/** One week of a row: the shares, their sum, which is the planned hours, and the level. */
function weekCell (shares: Map<Ref<Issue>, WorkloadShare>, capacityHours: number): WorkloadCell {
  const list = [...shares.values()]
  let plannedHours = 0
  for (const share of list) {
    plannedHours += share.hours
  }
  return { plannedHours, shares: list, level: workloadLevel(plannedHours, capacityHours) }
}

/** What putting the hours of one issue into weeks needs to know about the result. */
interface SpreadContext {
  /** Monday of the current week. */
  current: number
  /** Monday of the first week of the result. */
  first: number
  /** Number of weeks of the result. */
  count: number
  workingDays: WorkingDays
}

/**
 * Puts the hours of one open issue into the weeks they belong to. The issue has a start date, a due date or both.
 *
 * 1. Due before the current week: all hours into the current week.
 * 2. Start and due date: evenly over the working days from the later of start and the current week to the due date.
 * 3. Only a due date: into its week.
 * 4. Only a start date: into its week. A start before the current week is handled like case 1.
 *
 * Days before the current week take no hours. A range without one working day counts as one day in the week of the
 * due date. Weeks outside the result are left out. What an issue brings into a week is a share of the issue there.
 */
function spreadHours (
  shares: WeekShares,
  context: SpreadContext,
  issue: Ref<Issue>,
  hours: number,
  start: number | undefined,
  due: number | undefined
): void {
  const { current, first, count, workingDays } = context
  const put = (day: number): void => {
    const index = (weekStart(day) - first) / WEEK_MS
    if (index >= 0 && index < count) addShare(shares[index], issue, hours)
  }
  if (start === undefined || due === undefined || due < current) {
    put(Math.max(due ?? start ?? current, current))
    return
  }
  const from = Math.max(Math.min(start, due), current)
  const to = Math.max(start, due)
  const days = workingDays(from, to)
  if (days === 0) {
    put(to)
    return
  }
  // Only the weeks of the result are visited, however long the range is.
  const last = Math.min(count - 1, (weekStart(to) - first) / WEEK_MS)
  for (let index = Math.max(0, (weekStart(from) - first) / WEEK_MS); index <= last; index++) {
    const week = first + index * WEEK_MS
    const working = workingDays(Math.max(week, from), Math.min(week + LAST_DAY_OF_WEEK * DAY_MS, to))
    if (working > 0) addShare(shares[index], issue, (hours * working) / days)
  }
}

/**
 * Planned hours per person and calendar week, capacity per week and the level of each week.
 *
 * Only open issues with an assignee count. An issue above an open issue with hours is left out: its hours are in the
 * issues below. Issues without start and due date and issues without remaining hours bring no hours.
 *
 * Every cell also says which issues bring its hours and how much each of them brings ({@link WorkloadHours.shares}).
 * A share names one of the issues given to the calculation and no other document.
 *
 * Days are calendar days, so the change between summer and winter time has no effect. Work that is overdue lies in the
 * current week and nowhere else, whatever weeks are asked for.
 */
export function calculateWorkload (
  issues: readonly WorkloadIssue[],
  calendar: WorkloadCalendar,
  options: WorkloadOptions
): WorkloadResult {
  const offset = options.offset ?? 0
  const count = options.weeks ?? DEFAULT_WEEKS
  const current = weekStart(localDay(options.now, options.timeZone))
  const first = current + offset * WEEK_MS
  const workingDays = workingDaysOf(calendar)
  const weeks: WorkloadWeek[] = []
  for (let index = 0; index < count; index++) {
    const start = first + index * WEEK_MS
    const end = start + LAST_DAY_OF_WEEK * DAY_MS
    weeks.push({
      start,
      end,
      year: new Date(start + THURSDAY * DAY_MS).getUTCFullYear(),
      week: isoWeekNumber(new Date(start)),
      capacityHours: workingDays(start, end) * calendar.hoursPerDay
    })
  }
  const context: SpreadContext = { current, first, count, workingDays }

  const covered = new Set<Ref<Issue>>()
  for (const issue of issues) {
    if (isClosed(issue, options.statuses) || remainingHours(issue) === 0) continue
    for (const parent of issue.parents ?? []) {
      covered.add(parent.parentId)
    }
  }

  const people = new Map<Ref<Person>, WeekShares>()
  for (const issue of issues) {
    const assignee = issue.assignee ?? null
    if (assignee === null || isClosed(issue, options.statuses) || covered.has(issue._id)) continue
    let shares = people.get(assignee)
    if (shares === undefined) {
      shares = weeks.map(() => new Map<Ref<Issue>, WorkloadShare>())
      people.set(assignee, shares)
    }
    const hours = remainingHours(issue)
    if (hours === 0) continue
    const start = dateDay(issue.startDate, options.timeZone)
    const due = dateDay(issue.dueDate, options.timeZone)
    if (start !== undefined || due !== undefined) spreadHours(shares, context, issue._id, hours, start, due)
  }

  const rows = [...people]
    .sort((a, b) => compareIds(a[0], b[0]))
    .map(([assignee, shares]) => ({
      assignee,
      cells: shares.map((week, index) => weekCell(week, weeks[index].capacityHours))
    }))
  return { weeks, currentWeek: offset <= 0 && offset > -count ? Math.abs(offset) : -1, rows }
}
