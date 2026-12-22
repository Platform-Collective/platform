// SPDX-License-Identifier: EPL-2.0

import type { Person } from '@hcengineering/contact'
import type { Ref, Space, Status } from '@hcengineering/core'
import { createTimeScale, reduce, snapToUtcMidnight, workingDaysBetween } from '@hcengineering/gantt'
import task from '@hcengineering/task'
import type { Issue, IssueStatus } from '@hcengineering/tracker'
import {
  calculateWorkload,
  resolveWorkloadCalendar,
  workloadLevel,
  type WorkloadCalendar,
  type WorkloadIssue,
  type WorkloadLevel,
  type WorkloadOptions,
  type WorkloadProjectCalendar,
  type WorkloadResult,
  type WorkloadRow
} from '../workload/calc'

const MONDAY_TO_FRIDAY = 0b0011111
const MONDAY_TO_SATURDAY = 0b0011111 | 0b0100000
const MILLION = 1e6

/** A date without a time, as the date picker stores it: the calendar day at 12:00 UTC. */
function day (year: number, month: number, date: number): number {
  return Date.UTC(year, month - 1, date, 12)
}

/** A day as the Gantt stores it: what the Gantt makes of a date of the picker, the calendar day at 0:00 UTC. */
function ganttDay (year: number, month: number, date: number): number {
  return snapToUtcMidnight(day(year, month, date))
}

/** A public holiday, as HR delivers it: the calendar day at 0:00 UTC. */
function holiday (year: number, month: number, date: number): number {
  return Date.UTC(year, month - 1, date)
}

function calendar (
  holidays: readonly number[] = [],
  weekdayMask: number = MONDAY_TO_FRIDAY,
  hoursPerDay: number = 8
): WorkloadCalendar {
  return { weekdayMask, holidays: [...holidays], hoursPerDay }
}

function six (value: number): number {
  return Math.round(value * MILLION) / MILLION
}

const ZONE = 'Europe/Vienna'
/** Wednesday of week 49 of 2026 (30 November to 6 December). */
const NOW = day(2026, 12, 2)
const ANNA = 'anna' as Ref<Person>
const BEN = 'ben' as Ref<Person>
const OPEN = 'open' as Ref<IssueStatus>
const DONE = 'done' as Ref<IssueStatus>
const CANCELED = 'canceled' as Ref<IssueStatus>
const STATUSES = new Map<Ref<IssueStatus>, Pick<Status, 'category'>>([
  [OPEN, { category: task.statusCategory.Active }],
  [DONE, { category: task.statusCategory.Won }],
  [CANCELED, { category: task.statusCategory.Lost }]
])

/** Number of issues built so far; every issue gets its own id. */
let issueCount = 0

/** An open issue of Anna: 10 hours to do, no dates. */
function issue (fields: Partial<WorkloadIssue> = {}): WorkloadIssue {
  issueCount += 1
  return {
    _id: `issue-${issueCount}` as Ref<Issue>,
    status: OPEN,
    assignee: ANNA,
    estimation: 10,
    reportedTime: 0,
    startDate: null,
    dueDate: null,
    parents: [],
    ...fields
  }
}

/** An issue below `parent`. Like stored issues it lists every issue above itself in `parents`. */
function below (parent: WorkloadIssue, fields: Partial<WorkloadIssue> = {}): WorkloadIssue {
  const parentId = parent._id
  return issue({
    ...fields,
    parents: [
      ...(parent.parents ?? []),
      { parentId, identifier: 'P-1', parentTitle: 'Above', space: 'project' as Ref<Space> }
    ]
  })
}

/** An open issue of Anna with this id: 10 hours to do, no dates. */
function named (id: string, fields: Partial<WorkloadIssue> = {}): WorkloadIssue {
  return issue({ _id: id as Ref<Issue>, ...fields })
}

/** Calculates for the current week and the two weeks after it, or for the weeks asked for. */
function run (
  issues: readonly WorkloadIssue[],
  options: Partial<WorkloadOptions> = {},
  cal: WorkloadCalendar = calendar()
): WorkloadResult {
  return calculateWorkload(issues, cal, { now: NOW, timeZone: ZONE, statuses: STATUSES, weeks: 3, ...options })
}

function rowOf (result: WorkloadResult, assignee: Ref<Person>): WorkloadRow {
  const found = result.rows.find((candidate) => candidate.assignee === assignee)
  if (found === undefined) throw new Error(`no row for ${assignee}`)
  return found
}

/** Planned hours per week of a row, rounded to six decimals. */
function planned (result: WorkloadResult, assignee: Ref<Person> = ANNA): number[] {
  return rowOf(result, assignee).cells.map((cell) => six(cell.plannedHours))
}

function levels (result: WorkloadResult): WorkloadLevel[] {
  return rowOf(result, ANNA).cells.map((cell) => cell.level)
}

function labels (result: WorkloadResult): string[] {
  return result.weeks.map((week) => `${week.year}-W${week.week}`)
}

function capacities (result: WorkloadResult): number[] {
  return result.weeks.map((week) => week.capacityHours)
}

/** The shares of every cell of a row as text: the id and the hours of every issue in the order of the cell. */
function shares (result: WorkloadResult, assignee: Ref<Person> = ANNA): string[] {
  return rowOf(result, assignee).cells.map((cell) =>
    cell.shares.map((share) => `${share.issue}: ${six(share.hours)}`).join(', ')
  )
}

describe('spread over the weeks', () => {
  interface SpreadCase {
    name: string
    startDate?: number | null
    dueDate?: number | null
    planned: number[]
  }

  // Now is Wednesday of week 49. The result shows weeks 49, 50 and 51 of 2026.
  const cases: SpreadCase[] = [
    {
      name: 'due before the current week: everything into the current week',
      dueDate: day(2026, 11, 29),
      planned: [10, 0, 0]
    },
    {
      name: 'due weeks ago: everything into the current week',
      dueDate: day(2026, 11, 18),
      planned: [10, 0, 0]
    },
    {
      name: 'start and due before the current week: like an issue with a due date only',
      startDate: day(2026, 11, 16),
      dueDate: day(2026, 11, 20),
      planned: [10, 0, 0]
    },
    { name: 'due on Monday of the current week: not overdue', dueDate: day(2026, 11, 30), planned: [10, 0, 0] },
    {
      name: 'start and due inside the current week',
      startDate: day(2026, 12, 1),
      dueDate: day(2026, 12, 4),
      planned: [10, 0, 0]
    },
    {
      name: 'start and due over two weeks: by working days, 4 and 5',
      startDate: day(2026, 12, 1),
      dueDate: day(2026, 12, 11),
      planned: [six((10 * 4) / 9), six((10 * 5) / 9), 0]
    },
    {
      name: 'start and due over three weeks: by working days, 1, 5 and 5',
      startDate: day(2026, 12, 4),
      dueDate: day(2026, 12, 18),
      planned: [six(10 / 11), six(50 / 11), six(50 / 11)]
    },
    {
      name: 'started before the current week: the past days take no hours',
      startDate: day(2026, 11, 24),
      dueDate: day(2026, 12, 4),
      planned: [10, 0, 0]
    },
    {
      name: 'started before the current week and reaching into the next: by the 5 and 2 days left',
      startDate: day(2026, 11, 24),
      dueDate: day(2026, 12, 8),
      planned: [six(50 / 7), six(20 / 7), 0]
    },
    {
      name: 'start after the due date: the days between both count',
      startDate: day(2026, 12, 11),
      dueDate: day(2026, 12, 1),
      planned: [six((10 * 4) / 9), six((10 * 5) / 9), 0]
    },
    {
      name: 'start equals due on a working day',
      startDate: day(2026, 12, 9),
      dueDate: day(2026, 12, 9),
      planned: [0, 10, 0]
    },
    {
      name: 'start equals due on a Sunday: one day in this week',
      startDate: day(2026, 12, 6),
      dueDate: day(2026, 12, 6),
      planned: [10, 0, 0]
    },
    {
      name: 'only weekend days: one day in this week',
      startDate: day(2026, 12, 5),
      dueDate: day(2026, 12, 6),
      planned: [10, 0, 0]
    },
    {
      name: 'weekend before the due date',
      startDate: day(2026, 12, 5),
      dueDate: day(2026, 12, 7),
      planned: [0, 10, 0]
    },
    { name: 'due date only, next week', dueDate: day(2026, 12, 11), planned: [0, 10, 0] },
    { name: 'due date only, on a Sunday: the week of that day', dueDate: day(2026, 12, 13), planned: [0, 10, 0] },
    { name: 'due date only, after the shown weeks', dueDate: day(2026, 12, 25), planned: [0, 0, 0] },
    { name: 'start date only, next week', startDate: day(2026, 12, 8), planned: [0, 10, 0] },
    { name: 'start date only, this week: not overdue', startDate: day(2026, 11, 30), planned: [10, 0, 0] },
    {
      name: 'start date only, before the current week: like a due date before it',
      startDate: day(2026, 11, 25),
      planned: [10, 0, 0]
    },
    { name: 'no dates: in no week', planned: [0, 0, 0] }
  ]

  it.each(cases)('$name', ({ startDate, dueDate, planned: expected }) => {
    const result = run([issue({ startDate, dueDate })])

    expect(labels(result)).toEqual(['2026-W49', '2026-W50', '2026-W51'])
    expect(planned(result)).toEqual(expected)
  })

  interface CalendarCase {
    name: string
    holidays?: number[]
    weekdayMask?: number
    startDate: number
    dueDate: number
    planned: number[]
  }

  const calendarCases: CalendarCase[] = [
    {
      name: 'a holiday inside the range is no working day',
      holidays: [holiday(2026, 12, 8)],
      startDate: day(2026, 12, 7),
      dueDate: day(2026, 12, 11),
      planned: [0, 10, 0]
    },
    {
      name: 'a holiday moves hours to the next week',
      holidays: [holiday(2026, 12, 8)],
      startDate: day(2026, 12, 4),
      dueDate: day(2026, 12, 8),
      planned: [5, 5, 0]
    },
    {
      name: 'a week without working days inside the range takes no hours',
      holidays: [
        holiday(2026, 12, 7),
        holiday(2026, 12, 8),
        holiday(2026, 12, 9),
        holiday(2026, 12, 10),
        holiday(2026, 12, 11)
      ],
      startDate: day(2026, 12, 4),
      dueDate: day(2026, 12, 18),
      planned: [six(10 / 6), 0, six(50 / 6)]
    },
    {
      name: 'a range on holidays only: one day in the week of the due date',
      holidays: [
        holiday(2026, 12, 7),
        holiday(2026, 12, 8),
        holiday(2026, 12, 9),
        holiday(2026, 12, 10),
        holiday(2026, 12, 11)
      ],
      startDate: day(2026, 12, 7),
      dueDate: day(2026, 12, 11),
      planned: [0, 10, 0]
    },
    {
      name: 'Saturday is a working day in a six-day week',
      weekdayMask: MONDAY_TO_SATURDAY,
      startDate: day(2026, 12, 7),
      dueDate: day(2026, 12, 13),
      planned: [0, 10, 0]
    },
    {
      name: 'six-day week over two weeks: by 2 and 6 working days',
      weekdayMask: MONDAY_TO_SATURDAY,
      startDate: day(2026, 12, 4),
      dueDate: day(2026, 12, 12),
      planned: [2.5, 7.5, 0]
    },
    {
      name: 'a holiday on a Saturday of a six-day week is no working day',
      holidays: [holiday(2026, 12, 5)],
      weekdayMask: MONDAY_TO_SATURDAY,
      startDate: day(2026, 12, 4),
      dueDate: day(2026, 12, 5),
      planned: [10, 0, 0]
    }
  ]

  it.each(calendarCases)('$name', ({ holidays, weekdayMask, startDate, dueDate, planned: expected }) => {
    const result = run([issue({ startDate, dueDate })], {}, calendar(holidays, weekdayMask))

    expect(planned(result)).toEqual(expected)
  })

  it('spreads the remaining hours over the working days left, after the current week has begun', () => {
    const issues = [
      issue({ estimation: 12, dueDate: day(2026, 12, 11) }),
      issue({ estimation: 6, startDate: day(2026, 12, 7), dueDate: day(2026, 12, 11) }),
      issue({ estimation: 18, startDate: day(2026, 11, 30), dueDate: day(2026, 12, 11) })
    ]
    const result = calculateWorkload(issues, calendar([holiday(2026, 12, 8)]), {
      now: day(2026, 11, 28),
      timeZone: ZONE,
      statuses: STATUSES
    })

    expect(labels(result)).toEqual(['2026-W48', '2026-W49', '2026-W50', '2026-W51', '2026-W52', '2026-W53'])
    expect(planned(result)).toEqual([0, 10, 26, 0, 0, 0])
    expect(capacities(result)).toEqual([40, 40, 32, 40, 40, 40])
    // 26 of 32 hours.
    expect(levels(result)).toEqual(['normal', 'normal', 'normal', 'normal', 'normal', 'normal'])
  })

  it('keeps the rate per working day when the range reaches beyond the shown weeks', () => {
    // From Friday of week 49 to Friday of week 1 of 2027: 21 working days, 1, 5 and 5 of them in the shown weeks.
    const result = run([issue({ startDate: day(2026, 12, 4), dueDate: day(2027, 1, 1) })])

    expect(planned(result)).toEqual([six(10 / 21), six(50 / 21), six(50 / 21)])
  })

  it('spreads over every working day of a range of thousands of years', () => {
    // One hour for every working day from the current week on.
    const dueDate = Date.UTC(9999, 11, 31)
    const estimation = workingDaysBetween(Date.UTC(2026, 10, 30), dueDate, calendar())
    const result = run([issue({ estimation, startDate: Date.UTC(1970, 0, 1), dueDate })])

    expect(planned(result)).toEqual([5, 5, 5])
  })

  it('counts the working days of a range as a walk over its days does', () => {
    const holidays = [holiday(2026, 12, 8), holiday(2026, 12, 8), holiday(2026, 12, 12), holiday(2027, 1, 1)]
    for (const weekdayMask of [MONDAY_TO_FRIDAY, MONDAY_TO_SATURDAY, 0b1000001, 0]) {
      const cal = calendar(holidays, weekdayMask)
      for (let from = 0; from < 9; from++) {
        for (let length = 0; length < 40; length++) {
          const startDate = Date.UTC(2026, 10, 30 + from)
          const dueDate = Date.UTC(2026, 10, 30 + from + length)
          const days = workingDaysBetween(startDate, dueDate, cal)
          const result = run([issue({ estimation: Math.max(days, 1), startDate, dueDate })], { weeks: 9 }, cal)

          const weeks = result.weeks.map((week) =>
            week.end < startDate || week.start > dueDate
              ? 0
              : workingDaysBetween(Math.max(week.start, startDate), Math.min(week.end, dueDate), cal)
          )
          if (days > 0) expect(planned(result)).toEqual(weeks)
          expect(planned(result).reduce((sum, hours) => sum + hours, 0)).toBeCloseTo(Math.max(days, 1), 5)
        }
      }
    }
  })

  it('leaves the issues as they are', () => {
    const issues = [issue({ startDate: day(2026, 12, 4), dueDate: day(2026, 12, 18) })]
    const before = JSON.parse(JSON.stringify(issues))

    run(issues)

    expect(JSON.parse(JSON.stringify(issues))).toEqual(before)
  })
})

describe('capacity per week', () => {
  interface CapacityCase {
    name: string
    now: number
    holidays?: number[]
    weekdayMask?: number
    hoursPerDay?: number
    weeksBefore?: number
    capacityHours: number[]
  }

  const cases: CapacityCase[] = [
    { name: 'five days with 8 hours', now: NOW, capacityHours: [40, 40, 40] },
    { name: 'one holiday on a working day', now: NOW, holidays: [holiday(2026, 12, 2)], capacityHours: [32, 40, 40] },
    {
      name: 'two holidays',
      now: NOW,
      holidays: [holiday(2026, 12, 1), holiday(2026, 12, 2)],
      capacityHours: [24, 40, 40]
    },
    {
      name: 'a holiday on a Saturday changes nothing',
      now: NOW,
      holidays: [holiday(2026, 12, 5)],
      capacityHours: [40, 40, 40]
    },
    {
      name: 'a holiday on a Sunday changes nothing',
      now: NOW,
      holidays: [holiday(2026, 12, 6)],
      capacityHours: [40, 40, 40]
    },
    {
      name: 'a holiday on a Saturday of a six-day week',
      now: NOW,
      holidays: [holiday(2026, 12, 5)],
      weekdayMask: MONDAY_TO_SATURDAY,
      capacityHours: [40, 48, 48]
    },
    {
      name: 'a week without one working day',
      now: NOW,
      holidays: [holiday(2026, 11, 30), ...[1, 2, 3, 4].map((date) => holiday(2026, 12, date))],
      capacityHours: [0, 40, 40]
    },
    { name: 'six hours a day', now: NOW, hoursPerDay: 6, capacityHours: [30, 30, 30] },
    { name: 'seven and a half hours a day', now: NOW, hoursPerDay: 7.5, capacityHours: [37.5, 37.5, 37.5] },
    {
      name: 'the week of the change to summer time has 167 hours and five working days',
      now: day(2026, 3, 25),
      holidays: [holiday(2026, 3, 27)],
      capacityHours: [32, 40, 40]
    },
    {
      name: 'the week of the change to winter time has 169 hours and five working days',
      now: day(2026, 10, 21),
      holidays: [holiday(2026, 10, 23)],
      capacityHours: [32, 40, 40]
    },
    {
      name: 'the last two weeks of 2026 and the first of 2027, with Christmas and New Year',
      now: day(2026, 12, 30),
      holidays: [holiday(2026, 12, 25), holiday(2027, 1, 1)],
      weeksBefore: 1,
      capacityHours: [32, 32, 40, 40]
    }
  ]

  it.each(cases)('$name', ({ now, holidays, weekdayMask, hoursPerDay, weeksBefore, capacityHours }) => {
    // The issue only makes a row; it is due after the shown weeks and brings no hours.
    const result = run(
      [issue({ dueDate: day(2027, 3, 31) })],
      { now, offset: -(weeksBefore ?? 0), weeks: capacityHours.length },
      calendar(holidays, weekdayMask, hoursPerDay)
    )

    expect(capacities(result)).toEqual(capacityHours)
  })
})

describe('level of a week', () => {
  interface LevelCase {
    name: string
    plannedHours: number
    capacityHours: number
    level: WorkloadLevel
  }

  const cases: LevelCase[] = [
    { name: 'nothing planned', plannedHours: 0, capacityHours: 40, level: 'normal' },
    { name: 'below the capacity', plannedHours: 32, capacityHours: 40, level: 'normal' },
    { name: 'exactly the capacity', plannedHours: 40, capacityHours: 40, level: 'normal' },
    { name: 'above the capacity', plannedHours: 40.5, capacityHours: 40, level: 'overloaded' },
    { name: 'hours without capacity', plannedHours: 8, capacityHours: 0, level: 'overloaded' },
    { name: 'nothing planned in a week without capacity', plannedHours: 0, capacityHours: 0, level: 'normal' },
    { name: 'rounding noise below the limit', plannedHours: 9.999999999999998, capacityHours: 10, level: 'normal' },
    { name: 'rounding noise above the limit', plannedHours: 10.000000000000002, capacityHours: 10, level: 'normal' },
    { name: 'a hundredth above the limit', plannedHours: 10.01, capacityHours: 10, level: 'overloaded' }
  ]

  it.each(cases)('$name', ({ plannedHours, capacityHours, level }) => {
    expect(workloadLevel(plannedHours, capacityHours)).toBe(level)
  })

  it('takes the level of the hours against the capacity of the week', () => {
    const issues = [
      issue({ estimation: 40, dueDate: day(2026, 12, 4) }),
      issue({ estimation: 41, dueDate: day(2026, 12, 11) }),
      issue({ dueDate: day(2026, 12, 18) })
    ]

    expect(levels(run(issues))).toEqual(['normal', 'overloaded', 'normal'])
  })

  it('marks hours in a week without capacity as overloaded', () => {
    const cal = calendar([holiday(2026, 11, 30), ...[1, 2, 3, 4].map((date) => holiday(2026, 12, date))])

    expect(levels(run([issue({ dueDate: day(2026, 12, 4) })], {}, cal))).toEqual(['overloaded', 'normal', 'normal'])
  })
})

describe('calendar of the calculation', () => {
  const HOLIDAY = holiday(2026, 12, 8)
  const PROJECT_HOLIDAY = holiday(2026, 12, 7)
  const ROOT_HOLIDAY = holiday(2026, 12, 24)

  interface ChoiceCase {
    name: string
    projects: WorkloadProjectCalendar[]
    rootHolidays?: number[]
    expected: WorkloadCalendar
  }

  const cases: ChoiceCase[] = [
    {
      name: 'one project: its working days, its hours and its holidays',
      projects: [{ workingDaysConfig: { weekdayMask: MONDAY_TO_SATURDAY }, hoursPerDay: 7.5, holidays: [HOLIDAY] }],
      expected: { weekdayMask: MONDAY_TO_SATURDAY, hoursPerDay: 7.5, holidays: [HOLIDAY] }
    },
    {
      name: 'one project without settings: Monday to Friday with 8 hours and its holidays',
      projects: [{ holidays: [HOLIDAY] }],
      expected: { weekdayMask: MONDAY_TO_FRIDAY, hoursPerDay: 8, holidays: [HOLIDAY] }
    },
    {
      name: 'one project with empty settings',
      projects: [{ workingDaysConfig: null, hoursPerDay: null, holidays: [HOLIDAY] }],
      expected: { weekdayMask: MONDAY_TO_FRIDAY, hoursPerDay: 8, holidays: [HOLIDAY] }
    },
    {
      name: 'hours per day of 24',
      projects: [{ hoursPerDay: 24, holidays: [] }],
      expected: { weekdayMask: MONDAY_TO_FRIDAY, hoursPerDay: 24, holidays: [] }
    },
    {
      name: 'hours per day below 0 mean 8',
      projects: [{ hoursPerDay: -1, holidays: [] }],
      expected: { weekdayMask: MONDAY_TO_FRIDAY, hoursPerDay: 8, holidays: [] }
    },
    {
      name: 'hours per day above 24 mean 8',
      projects: [{ hoursPerDay: 25, holidays: [] }],
      expected: { weekdayMask: MONDAY_TO_FRIDAY, hoursPerDay: 8, holidays: [] }
    },
    {
      name: 'hours per day that are not a number mean 8',
      projects: [{ hoursPerDay: NaN, holidays: [] }],
      expected: { weekdayMask: MONDAY_TO_FRIDAY, hoursPerDay: 8, holidays: [] }
    },
    {
      name: 'several projects: Monday to Friday, 8 hours and the holidays of the root department',
      projects: [
        { workingDaysConfig: { weekdayMask: MONDAY_TO_SATURDAY }, hoursPerDay: 7.5, holidays: [HOLIDAY] },
        { holidays: [PROJECT_HOLIDAY] }
      ],
      rootHolidays: [ROOT_HOLIDAY],
      expected: { weekdayMask: MONDAY_TO_FRIDAY, hoursPerDay: 8, holidays: [ROOT_HOLIDAY] }
    },
    {
      name: 'no project: the holidays of the root department',
      projects: [],
      rootHolidays: [ROOT_HOLIDAY],
      expected: { weekdayMask: MONDAY_TO_FRIDAY, hoursPerDay: 8, holidays: [ROOT_HOLIDAY] }
    },
    {
      name: 'no project and no root holidays',
      projects: [],
      expected: { weekdayMask: MONDAY_TO_FRIDAY, hoursPerDay: 8, holidays: [] }
    }
  ]

  it.each(cases)('$name', ({ projects, rootHolidays, expected }) => {
    expect(resolveWorkloadCalendar(projects, rootHolidays)).toEqual(expected)
  })

  it('gives the calendar its own list of holidays', () => {
    const holidays = [HOLIDAY]

    const result = resolveWorkloadCalendar([{ holidays }])

    expect(result.holidays).not.toBe(holidays)
    expect(result.holidays).toEqual(holidays)
  })

  it('lowers the capacity with the holidays of the chosen project only', () => {
    const projects: WorkloadProjectCalendar[] = [
      { workingDaysConfig: { weekdayMask: MONDAY_TO_SATURDAY }, hoursPerDay: 6, holidays: [HOLIDAY] },
      { hoursPerDay: 4, holidays: [holiday(2026, 12, 7), holiday(2026, 12, 9)] }
    ]
    const issues = [issue({ dueDate: day(2026, 11, 30) })]

    // Six days a week with six hours; Tuesday of week 50 is a holiday.
    expect(capacities(run(issues, { weeks: 4 }, resolveWorkloadCalendar([projects[0]])))).toEqual([36, 30, 36, 36])
    // Several projects: the common calendar with the holiday of the root department in week 52.
    expect(capacities(run(issues, { weeks: 4 }, resolveWorkloadCalendar(projects, [ROOT_HOLIDAY])))).toEqual([
      40, 40, 40, 32
    ])
  })
})

describe('what counts', () => {
  it.each([
    { name: 'won', status: DONE },
    { name: 'lost', status: CANCELED }
  ])('a closed issue ($name) does not count, even with hours left', ({ status }) => {
    const result = run([issue({ status, estimation: 10, reportedTime: 2, dueDate: day(2026, 12, 4) })])

    expect(result.rows).toEqual([])
  })

  it('counts an issue whose status is not known', () => {
    const result = run([issue({ status: 'elsewhere' as Ref<IssueStatus>, dueDate: day(2026, 12, 4) })])

    expect(planned(result)).toEqual([10, 0, 0])
  })

  interface RemainingCase {
    name: string
    fields: Partial<WorkloadIssue>
    planned: number[]
  }

  const cases: RemainingCase[] = [
    {
      name: 'without estimation, with a due date',
      fields: { estimation: 0, dueDate: day(2026, 12, 4) },
      planned: [0, 0, 0]
    },
    {
      name: 'without estimation and without dates',
      fields: { estimation: 0 },
      planned: [0, 0, 0]
    },
    {
      name: 'time reported without estimation',
      fields: { estimation: 0, reportedTime: 3 },
      planned: [0, 0, 0]
    },
    {
      name: 'more reported than estimated: nothing left',
      fields: { estimation: 5, reportedTime: 8, dueDate: day(2026, 12, 4) },
      planned: [0, 0, 0]
    },
    {
      name: 'fully reported',
      fields: { estimation: 5, reportedTime: 5, dueDate: day(2026, 12, 4) },
      planned: [0, 0, 0]
    },
    {
      name: 'fully reported and without dates',
      fields: { estimation: 5, reportedTime: 5 },
      planned: [0, 0, 0]
    },
    {
      name: 'partly reported: what is left',
      fields: { estimation: 10, reportedTime: 4, dueDate: day(2026, 12, 4) },
      planned: [6, 0, 0]
    },
    {
      name: 'without dates',
      fields: {},
      planned: [0, 0, 0]
    },
    {
      name: 'an estimation that is not a number',
      fields: { estimation: NaN, reportedTime: NaN },
      planned: [0, 0, 0]
    },
    {
      name: 'a negative estimation',
      fields: { estimation: -2 },
      planned: [0, 0, 0]
    }
  ]

  it.each(cases)('$name', ({ fields, planned: expected }) => {
    // The person has a row in every case: the issue is open.
    expect(planned(run([issue(fields)]))).toEqual(expected)
  })

  it('adds the hours of several issues', () => {
    const issues = [
      issue({ estimation: 4, dueDate: day(2026, 12, 4) }),
      issue({ estimation: 2.5, startDate: day(2026, 12, 1), dueDate: day(2026, 12, 11) }),
      issue({ estimation: 0, dueDate: day(2026, 12, 4) }),
      issue({ estimation: 7 }),
      issue({ estimation: 3, dueDate: day(2026, 11, 29) })
    ]
    const result = run(issues)

    expect(planned(result)).toEqual([six(4 + 2.5 * (4 / 9) + 3), six((2.5 * 5) / 9), 0])
  })
})

describe('issues above and below', () => {
  const DUE = day(2026, 12, 4)

  it('an issue above an open issue with hours does not count', () => {
    const above = issue({ estimation: 10, dueDate: DUE })
    const belowIt = below(above, { estimation: 8, dueDate: DUE })
    const result = run([above, belowIt])

    expect(planned(result)).toEqual([8, 0, 0])
  })

  it('a closed issue below does not cover the issue above', () => {
    const above = issue({ estimation: 10, dueDate: DUE })

    expect(planned(run([above, below(above, { estimation: 8, status: DONE })]))).toEqual([10, 0, 0])
  })

  it('an issue below without hours does not cover the issue above', () => {
    const above = issue({ estimation: 10, dueDate: DUE })
    const result = run([above, below(above, { estimation: 0, dueDate: DUE })])

    expect(planned(result)).toEqual([10, 0, 0])
  })

  it('a fully reported issue below does not cover the issue above', () => {
    const above = issue({ estimation: 10, dueDate: DUE })

    expect(planned(run([above, below(above, { estimation: 8, reportedTime: 8, dueDate: DUE })]))).toEqual([10, 0, 0])
  })

  it('three levels: only the lowest issue with hours counts', () => {
    const top = issue({ estimation: 10, dueDate: DUE })
    const middle = below(top, { estimation: 6, dueDate: DUE })
    const bottom = below(middle, { estimation: 4, dueDate: DUE })

    expect(planned(run([top, middle, bottom]))).toEqual([4, 0, 0])
  })

  it('an issue in the middle without hours does not stop the lowest one from counting', () => {
    const top = issue({ estimation: 10, dueDate: DUE })
    const middle = below(top, { estimation: 0, dueDate: DUE })
    const bottom = below(middle, { estimation: 4, dueDate: DUE })
    const result = run([top, middle, bottom])

    expect(planned(result)).toEqual([4, 0, 0])
  })

  it('the issue below counts for its own person', () => {
    const above = issue({ estimation: 10, dueDate: DUE })
    const belowIt = below(above, { estimation: 8, assignee: BEN, dueDate: DUE })
    const result = run([above, belowIt])

    expect(result.rows.map((row) => row.assignee)).toEqual([BEN])
    expect(planned(result, BEN)).toEqual([8, 0, 0])
  })

  it('a covered issue without estimation and dates leaves the hours below alone', () => {
    const above = issue({ estimation: 0 })
    const result = run([above, below(above, { estimation: 8, dueDate: DUE })])

    expect(planned(result)).toEqual([8, 0, 0])
  })

  it('issues beside each other are independent', () => {
    const above = issue({ estimation: 10, dueDate: DUE })
    const belowIt = below(above, { estimation: 8, dueDate: DUE })
    const beside = issue({ estimation: 5, dueDate: day(2026, 12, 11) })

    expect(planned(run([above, beside, belowIt]))).toEqual([8, 5, 0])
  })

  it('issues above are known only among the given issues', () => {
    // The viewer does not see the issue below: the issue above counts with its own hours.
    const above = issue({ estimation: 10, dueDate: DUE })

    expect(planned(run([above]))).toEqual([10, 0, 0])
  })
})

describe('persons', () => {
  it('one row per person, in the order of the ids', () => {
    const issues = [
      issue({ assignee: BEN, dueDate: day(2026, 12, 8) }),
      issue({ assignee: ANNA, dueDate: day(2026, 12, 4) }),
      issue({ assignee: ANNA, estimation: 3, dueDate: day(2026, 12, 11) })
    ]
    const result = run(issues)

    expect(result.rows.map((row) => row.assignee)).toEqual([ANNA, BEN])
    expect(planned(result, ANNA)).toEqual([10, 3, 0])
    expect(planned(result, BEN)).toEqual([0, 10, 0])
    // Every row has one cell per week.
    expect(result.rows.map((row) => row.cells.length)).toEqual([3, 3])
  })

  it('a person without an issue that counts has no row', () => {
    expect(run([issue({ status: DONE, dueDate: day(2026, 12, 4) })]).rows).toEqual([])
    expect(run([]).rows).toEqual([])
  })

  it('an issue without a person makes no row, but still covers the issue above it', () => {
    const above = issue({ estimation: 10, dueDate: day(2026, 12, 4) })
    const missing = below(above, { dueDate: day(2026, 12, 4) })
    delete missing.assignee

    expect(run([issue({ assignee: null, dueDate: day(2026, 12, 4) }), missing]).rows).toEqual([])
    expect(run([above, missing]).rows).toEqual([])
  })

  it('accepts issues as they are stored', () => {
    // Compiles only when a stored issue carries everything the calculation reads.
    function calculateStored (issues: Issue[]): WorkloadResult {
      return calculateWorkload(issues, calendar(), { now: NOW, timeZone: ZONE, statuses: STATUSES })
    }
    const stored: unknown = issue({ dueDate: day(2026, 12, 4) })

    expect(planned(calculateStored([stored as Issue]))).toEqual([10, 0, 0, 0, 0, 0])
  })
})

describe('the issues behind the hours of a cell', () => {
  const FRIDAY = day(2026, 12, 4)
  const NEXT_FRIDAY = day(2026, 12, 11)

  it('two issues in a week and one over two weeks: the shares are the hours of each cell', () => {
    // Nine working days from Tuesday of week 49, four of them in week 49: 10 hours are 4 4/9 and 5 5/9.
    const issues = [
      named('a', { estimation: 4, dueDate: FRIDAY }),
      named('b', { estimation: 2.5, dueDate: FRIDAY }),
      named('c', { estimation: 10, startDate: day(2026, 12, 1), dueDate: NEXT_FRIDAY })
    ]
    const result = run(issues)

    expect(planned(result)).toEqual([10.944444, 5.555556, 0])
    expect(shares(result)).toEqual(['a: 4, b: 2.5, c: 4.444444', 'c: 5.555556', ''])
  })

  it('the hours of every cell are exactly the sum of its shares', () => {
    // Hours that do not divide evenly: 1.8 a day, 2 1/3 a day, 1/14 a day and 0.02 a day.
    const issues = [
      named('a', { estimation: 18, startDate: day(2026, 11, 30), dueDate: NEXT_FRIDAY }),
      named('b', { estimation: 7, startDate: FRIDAY, dueDate: day(2026, 12, 8) }),
      named('overdue', { estimation: 3, dueDate: day(2026, 11, 29) }),
      named('d', { assignee: BEN, estimation: 1, startDate: day(2026, 12, 1), dueDate: day(2026, 12, 18) })
    ]
    const result = run(issues)

    expect(shares(result)).toEqual(['a: 9, b: 2.333333, overdue: 3', 'a: 9, b: 4.666667', ''])
    expect(shares(result, BEN)).toEqual(['d: 0.285714', 'd: 0.357143', 'd: 0.357143'])
    expect(planned(result)).toEqual([14.333333, 13.666667, 0])
    expect(planned(result, BEN)).toEqual([0.285714, 0.357143, 0.357143])
    for (const cell of result.rows.flatMap((row) => row.cells)) {
      expect(cell.shares.reduce((sum, share) => sum + share.hours, 0)).toBe(cell.plannedHours)
    }
  })

  it('a closed issue and a covered issue above are no share', () => {
    const above = named('above', { estimation: 10, dueDate: FRIDAY })
    const issues = [
      above,
      below(above, { _id: 'below' as Ref<Issue>, estimation: 8, dueDate: FRIDAY }),
      named('closed', { status: DONE, estimation: 5, dueDate: FRIDAY }),
      named('canceled', { status: CANCELED, estimation: 6, dueDate: FRIDAY }),
      named('a', { estimation: 4, dueDate: FRIDAY })
    ]
    const result = run(issues)

    expect(planned(result)).toEqual([12, 0, 0])
    expect(shares(result)).toEqual(['below: 8, a: 4', '', ''])
  })

  it('an issue is one share in a cell, also when the input has it twice', () => {
    const issues = [
      named('a', { estimation: 3, dueDate: FRIDAY }),
      named('b', { estimation: 5, dueDate: FRIDAY }),
      named('a', { estimation: 2, dueDate: FRIDAY })
    ]
    const result = run(issues)

    expect(planned(result)).toEqual([10, 0, 0])
    expect(shares(result)).toEqual(['a: 5, b: 5', '', ''])
  })

  it('persons and weeks have their own shares', () => {
    const issues = [
      named('a', { estimation: 4, dueDate: FRIDAY }),
      named('c', { estimation: 10, startDate: day(2026, 12, 1), dueDate: NEXT_FRIDAY }),
      named('b', { assignee: BEN, estimation: 6, dueDate: FRIDAY }),
      named('d', { assignee: BEN, dueDate: day(2026, 12, 14) })
    ]
    const result = run(issues)

    expect(result.rows.map((row) => row.assignee)).toEqual([ANNA, BEN])
    expect(shares(result)).toEqual(['a: 4, c: 4.444444', 'c: 5.555556', ''])
    expect(shares(result, BEN)).toEqual(['b: 6', '', 'd: 10'])
    expect(planned(result)).toEqual([8.444444, 5.555556, 0])
    expect(planned(result, BEN)).toEqual([6, 0, 10])
  })

  it('the level of a cell stays the one of its hours: 100 percent are normal, more is overloaded', () => {
    const atTheLimit = [named('a', { estimation: 32, dueDate: FRIDAY }), named('b', { estimation: 8, dueDate: FRIDAY })]
    const above = [...atTheLimit, named('c', { estimation: 0.5, dueDate: FRIDAY })]

    expect(shares(run(atTheLimit))).toEqual(['a: 32, b: 8', '', ''])
    expect(planned(run(atTheLimit))).toEqual([40, 0, 0])
    expect(levels(run(atTheLimit))).toEqual(['normal', 'normal', 'normal'])
    expect(shares(run(above))).toEqual(['a: 32, b: 8, c: 0.5', '', ''])
    expect(planned(run(above))).toEqual([40.5, 0, 0])
    expect(levels(run(above))).toEqual(['overloaded', 'normal', 'normal'])
  })

  it('an issue that brings no hours into a week is no share of the week', () => {
    const issues = [
      named('a', { estimation: 4, dueDate: FRIDAY }),
      named('withoutDates', { estimation: 7 }),
      named('withoutEstimation', { estimation: 0, dueDate: FRIDAY }),
      named('fullyReported', { estimation: 5, reportedTime: 5, dueDate: FRIDAY }),
      named('afterTheWeeks', { estimation: 3, dueDate: day(2026, 12, 25) }),
      named('overTwoWeeks', { estimation: 8, startDate: day(2026, 12, 7), dueDate: day(2026, 12, 18) })
    ]
    const result = run(issues)

    expect(planned(result)).toEqual([4, 4, 4])
    expect(shares(result)).toEqual(['a: 4', 'overTwoWeeks: 4', 'overTwoWeeks: 4'])
  })

  it('an issue due before the current week is a share of the current week, with all of its hours', () => {
    const issues = [
      named('a', { estimation: 6, dueDate: day(2026, 11, 29) }),
      named('b', { estimation: 4, dueDate: FRIDAY })
    ]
    const result = run(issues)

    expect(planned(result)).toEqual([10, 0, 0])
    expect(shares(result)).toEqual(['a: 6, b: 4', '', ''])
  })

  it('the shares follow the working days of the calendar', () => {
    // Friday of week 49 to Tuesday of week 50, with Tuesday off: two working days, 5 hours each.
    const withTuesdayOff = named('a', { estimation: 10, startDate: FRIDAY, dueDate: day(2026, 12, 8) })
    const result = run([withTuesdayOff], {}, calendar([holiday(2026, 12, 8)]))

    expect(planned(result)).toEqual([5, 5, 0])
    expect(shares(result)).toEqual(['a: 5', 'a: 5', ''])
  })
})

describe('weeks of the result', () => {
  interface WeekCase {
    name: string
    now: number
    offset?: number
    weeks?: number
    labels: string[]
    currentWeek: number
  }

  const cases: WeekCase[] = [
    {
      name: 'the current week and five more',
      now: NOW,
      labels: ['2026-W49', '2026-W50', '2026-W51', '2026-W52', '2026-W53', '2027-W1'],
      currentWeek: 0
    },
    {
      name: 'weeks before and after the current week',
      now: NOW,
      offset: -2,
      weeks: 4,
      labels: ['2026-W47', '2026-W48', '2026-W49', '2026-W50'],
      currentWeek: 2
    },
    { name: 'only the current week', now: NOW, weeks: 1, labels: ['2026-W49'], currentWeek: 0 },
    {
      name: 'weeks after the current week only',
      now: NOW,
      offset: 2,
      weeks: 2,
      labels: ['2026-W51', '2026-W52'],
      currentWeek: -1
    },
    {
      name: 'weeks before the current week only',
      now: NOW,
      offset: -2,
      weeks: 2,
      labels: ['2026-W47', '2026-W48'],
      currentWeek: -1
    },
    {
      name: 'weeks ten years ahead',
      now: NOW,
      offset: 522,
      weeks: 2,
      labels: ['2036-W49', '2036-W50'],
      currentWeek: -1
    },
    {
      name: 'Monday and Sunday belong to the same week',
      now: day(2026, 12, 6),
      labels: ['2026-W49', '2026-W50', '2026-W51', '2026-W52', '2026-W53', '2027-W1'],
      currentWeek: 0
    },
    {
      name: 'the end of a year with 53 weeks: 2026',
      now: day(2026, 12, 30),
      weeks: 3,
      labels: ['2026-W53', '2027-W1', '2027-W2'],
      currentWeek: 0
    },
    {
      name: 'the first of January is still week 53 of 2026',
      now: day(2027, 1, 1),
      weeks: 3,
      labels: ['2026-W53', '2027-W1', '2027-W2'],
      currentWeek: 0
    },
    {
      name: 'the first Monday of 2027 starts week 1',
      now: day(2027, 1, 4),
      weeks: 3,
      labels: ['2027-W1', '2027-W2', '2027-W3'],
      currentWeek: 0
    },
    {
      name: 'a year with 52 weeks: 2024',
      now: day(2024, 12, 30),
      weeks: 3,
      labels: ['2025-W1', '2025-W2', '2025-W3'],
      currentWeek: 0
    },
    {
      name: 'the end of 2025',
      now: day(2025, 12, 31),
      weeks: 3,
      labels: ['2026-W1', '2026-W2', '2026-W3'],
      currentWeek: 0
    }
  ]

  it.each(cases)('$name', ({ now, offset, weeks, labels: expected, currentWeek }) => {
    const result = run([], { now, offset, weeks })

    expect(labels(result)).toEqual(expected)
    expect(result.currentWeek).toBe(currentWeek)
  })

  it('distant weeks have the hours of a long range; overdue work stays in the current week', () => {
    // One hour per working day from week 49 of 2026 on, for more than ten years.
    const startDate = Date.UTC(2026, 10, 30)
    const dueDate = Date.UTC(2037, 11, 31)
    const estimation = workingDaysBetween(startDate, dueDate, calendar())
    const issues = [issue({ estimation, startDate, dueDate }), issue({ dueDate: day(2026, 11, 18) })]

    expect(planned(run(issues, { offset: 522 }))).toEqual([5, 5, 5])
    expect(planned(run(issues))).toEqual([15, 5, 5])
    expect(planned(run(issues, { offset: -3 }))).toEqual([0, 0, 0])
  })

  it('weeks run from Monday to Sunday', () => {
    const [week] = run([]).weeks

    expect(week?.start).toBe(Date.UTC(2026, 10, 30))
    expect(week?.end).toBe(Date.UTC(2026, 11, 6))
    expect(week).toEqual({
      start: Date.UTC(2026, 10, 30),
      end: Date.UTC(2026, 11, 6),
      year: 2026,
      week: 49,
      capacityHours: 40
    })
  })

  it('the week of the year change runs across the end of the year', () => {
    const [week] = run([], { now: day(2027, 1, 1) }).weeks

    expect(week?.start).toBe(Date.UTC(2026, 11, 28))
    expect(week?.end).toBe(Date.UTC(2027, 0, 3))
    expect(week?.year).toBe(2026)
    expect(week?.week).toBe(53)
  })

  it('weeks before the current week get no hours', () => {
    const issues = [
      issue({ startDate: day(2026, 11, 24), dueDate: day(2026, 12, 4) }),
      issue({ dueDate: day(2026, 11, 18) })
    ]

    expect(planned(run(issues, { offset: -2, weeks: 5 }))).toEqual([0, 0, 20, 0, 0])
    expect(run(issues, { offset: -2, weeks: 5 }).currentWeek).toBe(2)
  })
})

describe('time zones', () => {
  const ZONES = [
    'UTC',
    'Europe/Vienna',
    'America/Los_Angeles',
    'Pacific/Pago_Pago',
    'America/St_Johns',
    'Asia/Kolkata',
    'Australia/Adelaide',
    'Pacific/Auckland',
    'Pacific/Kiritimati'
  ]

  interface ZoneCase {
    name: string
    timeZone: string
    now: number
    dueDate: number
    labels: string[]
    planned: number[]
  }

  it.each(ZONES)('a stored day is in the same week in %s', (timeZone) => {
    const result = run([issue({ dueDate: day(2026, 12, 8) })], { timeZone })

    expect(labels(result)).toEqual(['2026-W49', '2026-W50', '2026-W51'])
    expect(planned(result)).toEqual([0, 10, 0])
  })

  it.each(ZONES)('the days the date picker stores for Sunday and Monday lie in their weeks in %s', (timeZone) => {
    // The picker stores 12:00 UTC of the day. From UTC+12 on this is the next local day, so there it stores 12:00 UTC
    // of the day before, which is shown as the chosen day.
    const ahead = timeZone === 'Pacific/Auckland' || timeZone === 'Pacific/Kiritimati' ? 1 : 0
    const issues = [
      issue({ dueDate: day(2026, 12, 6 - ahead) }),
      issue({ assignee: BEN, dueDate: day(2026, 12, 7 - ahead) })
    ]
    const result = run(issues, { timeZone })

    expect(planned(result)).toEqual([10, 0, 0])
    expect(planned(result, BEN)).toEqual([0, 10, 0])
  })

  describe('days as the Gantt stores them', () => {
    // The Gantt counts in days at 0:00 UTC and stores the days of a bar that way. West of UTC, 0:00 UTC is the
    // evening before, so the local day of such a value would be one day early. It is the day of the Gantt in
    // every zone.
    it.each(ZONES)('a one-day bar dragged onto Monday of week 50 is in week 50 in %s', (timeZone) => {
      // The bar lies on Wednesday of week 49 and moves five days. The Gantt stores the days of the preview as they are.
      const wednesday = ganttDay(2026, 12, 2)
      const timeScale = createTimeScale('week', wednesday)
      const pressed = reduce(
        { kind: 'idle' },
        {
          type: 'mousedown-bar',
          target: { kind: 'issue', doc: { _id: 'dragged' } },
          originStart: wednesday,
          originEnd: wednesday,
          edge: 'body',
          cursorX: 200
        },
        timeScale
      )
      const moved = reduce(pressed, { type: 'mousemove', cursorX: 200 + 5 * timeScale.pxPerDay }, timeScale)
      if (moved.kind !== 'dragging-body') throw new Error('the drag did not start')
      const result = run([issue({ estimation: 8, startDate: moved.previewStart, dueDate: moved.previewEnd })], {
        timeZone
      })

      expect(planned(result)).toEqual([0, 8, 0])
    })

    interface GanttCase {
      name: string
      startDate?: number | null
      dueDate?: number | null
      planned: number[]
    }

    // Now is Wednesday of week 49. The result shows weeks 49, 50 and 51 of 2026.
    const cases: GanttCase[] = [
      {
        name: 'a one-day bar on Monday of the next week',
        startDate: ganttDay(2026, 12, 7),
        dueDate: ganttDay(2026, 12, 7),
        planned: [0, 10, 0]
      },
      {
        name: 'a bar from Monday to Friday of the next week',
        startDate: ganttDay(2026, 12, 7),
        dueDate: ganttDay(2026, 12, 11),
        planned: [0, 10, 0]
      },
      {
        name: 'a bar from Friday to Tuesday over the week end: by 1 and 2 working days',
        startDate: ganttDay(2026, 12, 4),
        dueDate: ganttDay(2026, 12, 8),
        planned: [six(10 / 3), six(20 / 3), 0]
      },
      {
        name: 'due on Monday of the current week: not overdue',
        dueDate: ganttDay(2026, 11, 30),
        planned: [10, 0, 0]
      },
      {
        name: 'start on Monday of the current week: not overdue',
        startDate: ganttDay(2026, 11, 30),
        planned: [10, 0, 0]
      },
      {
        name: 'due on Sunday before the current week: overdue',
        dueDate: ganttDay(2026, 11, 29),
        planned: [10, 0, 0]
      },
      { name: 'due on Monday of the next week', dueDate: ganttDay(2026, 12, 7), planned: [0, 10, 0] }
    ]

    describe.each(ZONES)('in %s', (timeZone) => {
      it.each(cases)('$name', ({ startDate, dueDate, planned: expected }) => {
        const result = run([issue({ startDate, dueDate })], { timeZone })

        expect(planned(result)).toEqual(expected)
      })
    })

    it('counts a time of day by its local day, also one hour after a day of the Gantt', () => {
      // Monday of week 50 at 1:00 UTC is still Sunday in Los Angeles.
      const issues = [
        issue({ startDate: ganttDay(2026, 12, 7), dueDate: ganttDay(2026, 12, 7) }),
        issue({ assignee: BEN, dueDate: Date.UTC(2026, 11, 7, 1) })
      ]
      const result = run(issues, { timeZone: 'America/Los_Angeles' })

      expect(planned(result)).toEqual([0, 10, 0])
      expect(planned(result, BEN)).toEqual([10, 0, 0])
    })
  })

  const stampCases: ZoneCase[] = [
    {
      name: 'UTC',
      timeZone: 'UTC',
      now: NOW,
      dueDate: Date.UTC(2026, 11, 6, 23, 30),
      labels: ['2026-W49', '2026-W50', '2026-W51'],
      planned: [10, 0, 0]
    },
    {
      name: 'seven and a half hours behind',
      timeZone: 'America/Los_Angeles',
      now: NOW,
      dueDate: Date.UTC(2026, 11, 6, 23, 30),
      labels: ['2026-W49', '2026-W50', '2026-W51'],
      planned: [10, 0, 0]
    },
    {
      name: 'one hour ahead',
      timeZone: 'Europe/Vienna',
      now: NOW,
      dueDate: Date.UTC(2026, 11, 6, 23, 30),
      labels: ['2026-W49', '2026-W50', '2026-W51'],
      planned: [0, 10, 0]
    },
    {
      name: 'thirteen hours ahead',
      timeZone: 'Pacific/Auckland',
      now: NOW,
      dueDate: Date.UTC(2026, 11, 6, 23, 30),
      labels: ['2026-W49', '2026-W50', '2026-W51'],
      planned: [0, 10, 0]
    }
  ]

  it.each(stampCases)(
    'a timestamp with a time counts by its day in its zone, $name',
    ({ timeZone, now, dueDate, labels: expectedLabels, planned: expected }) => {
      const result = run([issue({ dueDate })], { timeZone, now })

      expect(labels(result)).toEqual(expectedLabels)
      expect(planned(result)).toEqual(expected)
    }
  )

  it.each([
    {
      name: 'one hour ahead',
      timeZone: 'Europe/Vienna',
      labels: ['2026-W50', '2026-W51', '2026-W52'],
      planned: [10, 0, 0]
    },
    { name: 'at UTC', timeZone: 'UTC', labels: ['2026-W49', '2026-W50', '2026-W51'], planned: [0, 10, 0] }
  ])(
    'the current week is the week of now in its zone, $name',
    ({ timeZone, labels: expectedLabels, planned: expected }) => {
      // Sunday 23:30 UTC is Monday 0:30 in Vienna.
      const result = run([issue({ dueDate: day(2026, 12, 7) })], { timeZone, now: Date.UTC(2026, 11, 6, 23, 30) })

      expect(labels(result)).toEqual(expectedLabels)
      expect(planned(result)).toEqual(expected)
    }
  )

  it('now is a local day also at 0:00 UTC, which is still Sunday in New York', () => {
    const monday = Date.UTC(2026, 11, 7)

    expect(labels(run([], { now: monday, timeZone: 'America/New_York' }))[0]).toBe('2026-W49')
    expect(labels(run([], { now: monday, timeZone: 'UTC' }))[0]).toBe('2026-W50')
  })

  it.each([
    {
      name: 'the night of the change to summer time',
      before: Date.UTC(2026, 2, 29, 0, 30),
      after: Date.UTC(2026, 2, 29, 1, 30),
      labels: ['2026-W13', '2026-W14', '2026-W15']
    },
    {
      name: 'the night of the change to winter time',
      before: Date.UTC(2026, 9, 24, 22, 30),
      after: Date.UTC(2026, 9, 25, 1, 30),
      labels: ['2026-W43', '2026-W44', '2026-W45']
    }
  ])('$name does not move a day', ({ before, after, labels: expectedLabels }) => {
    // Both instants are the same Sunday in Vienna: one hour before the clocks are changed and one hour after.
    const issues = [issue({ dueDate: before }), issue({ estimation: 4, dueDate: after })]

    expect(labels(run(issues, { now: before }))).toEqual(expectedLabels)
    expect(planned(run(issues, { now: before }))).toEqual([14, 0, 0])
    expect(planned(run(issues, { now: after }))).toEqual([14, 0, 0])
    expect(planned(run(issues, { timeZone: 'UTC', now: before }))).toEqual([14, 0, 0])
  })

  it('counts in the zone of the device when no zone is given', () => {
    const issues = [issue({ dueDate: Date.UTC(2026, 11, 6, 23, 30) })]
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone

    expect(planned(run(issues, { timeZone: zone }))).toEqual(planned(run(issues, { timeZone: undefined })))
    expect(labels(run(issues, { timeZone: zone }))).toEqual(labels(run(issues, { timeZone: undefined })))
  })
})
