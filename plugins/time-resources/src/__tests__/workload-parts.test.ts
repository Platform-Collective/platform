/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Ref, Status } from '@hcengineering/core'
import type { Person } from '@hcengineering/contact'
import task from '@hcengineering/task'
import tracker, { type Issue, type IssueStatus } from '@hcengineering/tracker'
import view from '@hcengineering/view'
import type { WorkloadCalendar, WorkloadIssue, WorkloadResult, WorkloadWeek } from '../workload/calc'
import {
  DONE,
  NOW,
  OPEN,
  PERSON_A,
  PERSON_B,
  createHarness,
  type Entry,
  type WorkloadHarness
} from './workload-view-harness'

/**
 * The cell and the list of the workload view, mounted on their own. The hours come from the real calculation of the
 * synthetic stock: two persons, two weeks with hours, and a closed issue that brings none.
 */

const CALENDAR: WorkloadCalendar = { weekdayMask: 0b0011111, hoursPerDay: 8, holidays: [] }
const STATUSES = new Map<Ref<IssueStatus>, Pick<Status, 'category'>>([
  [OPEN, { category: task.statusCategory.Active }],
  [DONE, { category: task.statusCategory.Won }]
])
/** Week 49 of 2026, from Monday to Sunday, with five working days of 8 hours. */
const WEEK_49: WorkloadWeek = {
  start: Date.UTC(2026, 10, 30),
  end: Date.UTC(2026, 11, 6),
  year: 2026,
  week: 49,
  capacityHours: 40
}
/** Person B in week 49: 41 hours, and 8 hours over four of nine working days. */
const B_IN_WEEK_49 = 41 + (8 * 4) / 9
const B_FIRST_LINE = {
  identifier: 'SYN-5',
  title: 'Synthetic issue B1',
  href: 'http://localhost/#issue-b1',
  hours: '41h'
}
const B_SECOND_LINE = {
  identifier: 'SYN-6',
  title: 'Synthetic issue B2',
  href: 'http://localhost/#issue-b2',
  hours: '3.56h'
}

let h: WorkloadHarness

beforeEach(() => {
  h = createHarness()
})

afterEach(() => {
  h.destroy()
})

/** The calculation of the stock for week 49 and the two weeks after. */
function calculated (): WorkloadResult | undefined {
  return h.calc()?.calculateWorkload(h.delivered, CALENDAR, { now: NOW, statuses: STATUSES, weeks: 3 })
}

/**
 * What the view hands the list for a person and a week, built as the view builds it. `stock` is what the
 * calculation counts, `issues` what it asks for the identifiers and the titles.
 */
function listProps (
  person: Ref<Person>,
  week: number,
  issues: Issue[] = h.delivered,
  stock: readonly WorkloadIssue[] = h.delivered
): Record<string, unknown> | undefined {
  const result = h.calc()?.calculateWorkload(stock, CALENDAR, { now: NOW, statuses: STATUSES, weeks: 3 })
  const row = result?.rows.find((it) => it.assignee === person)
  const cell = row?.cells.at(week)
  const days = result?.weeks.at(week)
  if (row === undefined || cell === undefined || days === undefined) return undefined
  return {
    person: row.assignee,
    week: days,
    today: new Date(NOW),
    hours: cell.plannedHours,
    level: cell.level,
    entries: h.viewModel()?.workloadList(cell, issues)
  }
}

it('the cell shows the hours with their unit; an overloaded cell also names its level', () => {
  const normal = h.mountPart('WorkloadCell.svelte', { hours: 12, level: 'normal' })
  const overloaded = h.mountPart('WorkloadCell.svelte', { hours: B_IN_WEEK_49, level: 'overloaded' })
  const empty = h.mountPart('WorkloadCell.svelte', { hours: 0, level: 'normal' })
  const cell = '[data-id="workload-cell"]'

  expect(h.hours(h.element(normal, cell))).toBe('12h')
  expect(h.element(normal, cell)?.textContent?.trim()).toBe('12h')
  expect(h.element(normal, cell)?.dataset.level).toBe('normal')
  expect(h.element(normal, 'svg')).toBeUndefined()

  expect(h.hours(h.element(overloaded, cell))).toMatch(/^44[.,]56h$/)
  expect(h.element(overloaded, cell)?.dataset.level).toBe('overloaded')
  // The level is said for screen readers and drawn as a mark for the eye, so the color is not its only sign.
  expect(h.element(overloaded, cell)?.textContent?.trim()).toMatch(/^44[.,]56h\s+Overloaded$/)
  expect(h.element(overloaded, 'svg')).toBeDefined()
  expect(h.element(overloaded, '[data-id="icon-info"]')?.classList.contains('svg-small')).toBe(true)
  expect(h.element(overloaded, '[data-id="icon-info"]')?.getAttribute('fill')).toBe('currentColor')

  expect(h.hours(h.element(empty, cell))).toBe('0h')
})

it('the cell names its element when it is activated', () => {
  const mounted = h.mountOpenedCell({ hours: 12, level: 'normal' })

  h.click(mounted, '[data-id="workload-cell"]')

  expect(h.opened()).toBeInstanceOf(HTMLElement)
  expect(h.opened()).toBe(h.element(mounted, '[data-id="workload-cell"]'))
})

it('the list names the identifier of each issue, links its title and shows its hours; the lines add up to the cell', async () => {
  const list = h.mountPart('WorkloadList.svelte', listProps(PERSON_B, 0) ?? {})
  await h.settle()

  expect(h.lines(list)).toEqual({ lines: [B_FIRST_LINE, B_SECOND_LINE], sum: '44.56h' })
  expect(h.texts(list, '[data-id="workload-list"] .header .label')).toEqual(['Week 49'])
  expect(h.texts(list, '[data-id="workload-list-level"]')).toEqual(['Overloaded'])
  expect(
    h.element(list, '[data-id="workload-list-level"] [data-id="icon-info"]')?.classList.contains('svg-small')
  ).toBe(true)
  expect(h.element(list, '[data-id="workload-list-level"] [data-id="icon-info"]')?.getAttribute('fill')).toBe(
    'currentColor'
  )
  expect(h.element(list, 'a')?.getAttribute('title')).toBe('Synthetic issue B1')
  // The list takes the focus when it opens.
  expect(h.element(list, '[data-id="workload-list"]')).toBe(document.activeElement)
  expect(
    calculated()
      ?.rows.find((it) => it.assignee === PERSON_B)
      ?.cells.at(0)?.plannedHours
  ).toBeCloseTo(44.56, 2)
})

it('shares DocNavLink href generation with its panel props and query string', async () => {
  const object = h.delivered[0]

  expect(
    await h.docHref(object, { source: 'workload' }, view.component.EditDoc, { tab: 'issues', sort: 'due date' })
  ).toBe('http://localhost/#issue-a1?tab=issues&sort=due+date')
})

it('the list of a cell without hours says that nothing is planned and has no sum', () => {
  const list = h.mountPart('WorkloadList.svelte', listProps(PERSON_B, 2) ?? {})

  expect(h.texts(list, '[data-id="workload-list-empty"]')).toEqual(['No planned hours in this week.'])
  expect(h.lines(list)).toEqual({ lines: [], sum: '' })
})

/** An open issue of person B: one hour from the Friday of week 49 to the Tuesday of the week after. */
function thirdOfAnHour (name: string, index: number): Issue {
  return {
    _id: `issue-${name}` as Ref<Issue>,
    _class: tracker.class.Issue,
    identifier: `SYN-T${index + 1}`,
    title: `Third ${index + 1}`,
    status: OPEN,
    assignee: PERSON_B,
    estimation: 1,
    reportedTime: 0,
    // Three working days, one of them in week 49.
    startDate: Date.UTC(2026, 11, 4, 12),
    dueDate: Date.UTC(2026, 11, 8, 12)
  } as unknown as Issue
}

it('the lines add up to the sum as it is written when every line has to be rounded', async () => {
  // A third of an hour three times: the cell has their sum.
  const thirds = ['t1', 't2', 't3'].map(thirdOfAnHour)
  const list = h.mountPart('WorkloadList.svelte', listProps(PERSON_B, 0, thirds, thirds) ?? {})
  await h.settle()

  expect(h.lines(list)).toEqual({
    lines: [
      { identifier: 'SYN-T1', title: 'Third 1', href: 'http://localhost/#issue-t1', hours: '0.34h' },
      { identifier: 'SYN-T2', title: 'Third 2', href: 'http://localhost/#issue-t2', hours: '0.33h' },
      { identifier: 'SYN-T3', title: 'Third 3', href: 'http://localhost/#issue-t3', hours: '0.33h' }
    ],
    sum: '1h'
  })
})

it('an issue that is not in the stock is a line without link; its hours stay, so the lines still add up', async () => {
  // The second issue is not in what was delivered: nothing is asked for it.
  const delivered = h.delivered.filter((it) => it._id !== 'issue-b2')
  const list = h.mountPart('WorkloadList.svelte', listProps(PERSON_B, 0, delivered) ?? {})
  await h.settle()

  expect(h.lines(list)).toEqual({
    lines: [B_FIRST_LINE, { identifier: '', title: '', href: '', hours: '3.56h' }],
    sum: '44.56h'
  })
})

it('the list takes identifier and title from the stock, one line per share, and adds up to the cell', () => {
  const b = calculated()
    ?.rows.find((it) => it.assignee === PERSON_B)
    ?.cells.at(0)
  const a = calculated()
    ?.rows.find((it) => it.assignee === PERSON_A)
    ?.cells.at(0)
  const entries: Entry[] | undefined = b === undefined ? undefined : h.viewModel()?.workloadList(b, h.delivered)

  expect(entries?.map((entry) => [entry.issue, entry.doc?.identifier, entry.doc?.title, entry.hours])).toEqual([
    ['issue-b1', 'SYN-5', 'Synthetic issue B1', 41],
    ['issue-b2', 'SYN-6', 'Synthetic issue B2', (8 * 4) / 9]
  ])
  expect(entries?.reduce((sum, entry) => sum + entry.hours, 0)).toBe(b?.plannedHours)
  // The closed issue A3 has 30 hours left and is no share.
  expect(a?.shares.map((share) => share.issue)).toEqual(['issue-a1'])
  expect(a?.plannedHours).toBe(12)
})

it('hours are text with at most two decimals, in the locale of the device or the one given', () => {
  const view = h.viewModel()

  expect(view?.formatWorkloadHours(12, 'en')).toBe('12')
  expect(view?.formatWorkloadHours(0, 'en')).toBe('0')
  expect(view?.formatWorkloadHours(44.555556, 'en')).toBe('44.56')
  expect(view?.formatWorkloadHours(4.444444, 'en')).toBe('4.44')
  expect(view?.formatWorkloadHours(12.5, 'de')).toBe('12,5')
  expect(view?.formatWorkloadHours(1234.5, 'en')).toBe('1,234.5')
  expect(view?.formatWorkloadHours(1234.5, 'de')).toBe('1.234,5')
  expect(view?.formatWorkloadHours(12.5)).toMatch(/^12[.,]5$/)
})

it('rounds the hours of the lines of a list so that they add up to its sum as it is written', () => {
  const view = h.viewModel()
  const text = (hours: number): string | undefined => view?.formatWorkloadHours(hours, 'en')
  const lines = (shares: number[], total: number): Array<string | undefined> | undefined =>
    view?.workloadLineHours(shares, total)?.map(text)

  // Three thirds of an hour are three lines of 0.33 next to a sum of 1: the first line gets the hundredth.
  expect(lines([1 / 3, 1 / 3, 1 / 3], 1)).toEqual(['0.34', '0.33', '0.33'])
  // A whole number and a fraction, as the list of the stock: nothing to give.
  expect(lines([41, (8 * 4) / 9], 41 + (8 * 4) / 9)).toEqual(['41', '3.56'])
  // The hundredth goes to the line that lies nearest to its next hundredth, wherever it is.
  expect(lines([0.331, 0.336], 0.667)).toEqual(['0.33', '0.34'])
  expect(lines([0.334, 0.334], 0.668)).toEqual(['0.34', '0.33'])
  // A line that would round away to nothing can carry the hundredth of the sum.
  expect(lines([0.004, 0.004], 0.008)).toEqual(['0.01', '0'])
  // One line is the sum, also where the rounding has to decide.
  expect(lines([0.125], 0.125)).toEqual([text(0.125)])

  // Whatever the hours are: the lines add up to the sum as it is written, and no line is off by more than 0.01.
  let seed = 42
  const next = (): number => {
    seed = (seed * 48271) % 2147483647
    return seed / 2147483647
  }
  for (let round = 0; round < 300; round++) {
    const shares = Array.from(
      { length: 1 + Math.floor(next() * 5) },
      () => Math.floor(next() * 4000) / (2 + Math.floor(next() * 9))
    )
    const total = shares.reduce((sum, share) => sum + share, 0)
    const written = lines(shares, total) ?? []
    const hundredths = (value: string | undefined): number => Math.round(Number(value?.replaceAll(',', '')) * 100)

    expect(written.reduce((sum, value) => sum + hundredths(value), 0)).toBe(hundredths(text(total)))
    for (const [index, value] of written.entries()) {
      expect(Math.abs(hundredths(value) - shares[index] * 100)).toBeLessThanOrEqual(1 + 1e-6)
    }
  }
})

it('names the day a week starts with, and the year of a day that lies in another year', () => {
  const view = h.viewModel()
  const today = new Date(NOW)

  expect(view?.formatWorkloadDay(WEEK_49.start, today, 'en')).toBe('Nov 30')
  expect(view?.formatWorkloadDay(WEEK_49.start, today, 'de')).toBe('30. Nov.')
  expect(view?.formatWorkloadDay(Date.UTC(2027, 0, 4), today, 'en')).toBe('Jan 4, 2027')
  expect(view?.workloadWeekRange(WEEK_49, today, 'en')).toBe('Nov 30 – Dec 6')
  expect(view?.workloadWeekRange({ ...WEEK_49, end: Date.UTC(2027, 0, 3) }, today, 'en')).toBe('Nov 30 – Jan 3, 2027')
})

it('counts whole weeks between the weeks of two days, forward and backward', () => {
  const view = h.viewModel()
  const today = new Date(NOW)

  expect(view?.workloadWeekOffset(today, today)).toBe(0)
  // The Sunday of the same week, late; and the Monday after it, early.
  expect(view?.workloadWeekOffset(today, new Date(2026, 11, 6, 23, 30))).toBe(0)
  expect(view?.workloadWeekOffset(today, new Date(2026, 11, 7, 0, 30))).toBe(1)
  // The week before; and the first week of 2027, five weeks on.
  expect(view?.workloadWeekOffset(today, new Date(2026, 10, 23, 9))).toBe(-1)
  expect(view?.workloadWeekOffset(today, new Date(2027, 0, 4, 9))).toBe(5)
  // Twenty-four weeks on, over the change to summer time; and the same way back.
  expect(view?.workloadWeekOffset(today, new Date(2027, 4, 17, 9))).toBe(24)
  expect(view?.workloadWeekOffset(new Date(2027, 4, 17, 9), today)).toBe(-24)
})
