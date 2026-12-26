/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import hr from '@hcengineering/hr'
import tracker, { type Issue } from '@hcengineering/tracker'
import type { WorkloadWeek } from '../workload/calc'
import {
  DONE,
  NOW,
  OTHER_PROJECT,
  PERSON_A,
  PERSON_B,
  PROJECT,
  createHarness,
  type Entry,
  type Mounted,
  type WorkloadHarness
} from './workload-view-harness'

/**
 * The workload view of the team planner for a project: the real `Workload.svelte` with the real data store and the
 * real calculation, fed by a fake server that applies the read rule. The popup layer is a stand-in that hands the
 * list to the test.
 */

/** The clock of the tests is Wednesday of week 49 of 2026. */
const WEEKS = ['2026-W49', '2026-W50', '2026-W51', '2026-W52', '2026-W53', '2027-W1']
const WEEKS_AFTER = ['2026-W50', '2026-W51', '2026-W52', '2026-W53', '2027-W1', '2027-W2']
const WEEK_49: WorkloadWeek = {
  start: Date.UTC(2026, 10, 30),
  end: Date.UTC(2026, 11, 6),
  year: 2026,
  week: 49,
  capacityHours: 40
}
const NORMAL = ['normal', 'normal', 'normal', 'normal', 'normal', 'normal']
/** Person A: 12 hours in week 49, 40 in week 50, 6 in week 51. */
const HOURS_A = ['12h', '40h', '6h', '0h', '0h', '0h']
/** Person B: 41 hours and 8 hours over four of nine days in week 49, 8 hours over five of nine days in week 50. */
const HOURS_B = ['44.56h', '4.44h', '0h', '0h', '0h', '0h']
const ROWS = [
  { person: PERSON_A, hours: HOURS_A, levels: NORMAL },
  { person: PERSON_B, hours: HOURS_B, levels: ['overloaded', ...NORMAL.slice(1)] }
]
const B_WEEK_49 = 41 + (8 * 4) / 9
const CELL_A = '[data-person="person-a"] [data-id="workload-cell"]'
const CELL_B = '[data-person="person-b"] [data-id="workload-cell"]'

let h: WorkloadHarness

beforeEach(() => {
  h = createHarness()
})

afterEach(() => {
  h.destroy()
})

/** Mounts the view and lets the server answer. */
async function shown (): Promise<ReturnType<WorkloadHarness['mountView']>> {
  const view = h.mountView()
  await h.settle()
  return view
}

it('has one cell per person and week, with the hours and the level of the calculation; a closed issue brings none', async () => {
  const view = await shown()

  // The closed issue A3 has 30 hours left and brings none. The 5 hours without a person are in no row. The
  // 50 hours of the other project are nowhere: the server does not deliver that issue.
  expect(h.weeks(view)).toEqual(WEEKS)
  expect(h.rows(view)).toEqual(ROWS)
})

it('says that the hours are for this project only', async () => {
  const view = await shown()

  expect(h.texts(view, '[data-id="workload-project-only"]')).toEqual(['Hours for this project only'])
})

it('asks only the three queries of the data store, for the chosen project', async () => {
  await shown()

  expect(h.server.calls.map((call) => call._class)).toEqual([
    hr.class.Department,
    hr.class.PublicHoliday,
    tracker.class.Issue
  ])
  expect(h.server.asked(h.viewer, tracker.class.Project)).toEqual([])
  expect(h.server.asked(h.viewer, tracker.class.IssueStatus)).toEqual([])
  expect(h.server.asked(h.viewer, tracker.class.Issue)).toEqual([{ space: PROJECT, status: { $nin: [DONE] } }])
})

it('asks nothing of HR without the HR model', async () => {
  h.destroy()
  h = createHarness({ hrModel: false })
  const view = h.mountView()
  await h.settle()

  expect(h.server.calls.map((call) => call._class)).toEqual([tracker.class.Issue])
  expect(h.rows(view)).toEqual(ROWS)
})

it('shows a loading sign until the queries have answered, then the cells', async () => {
  const view = h.mountView()

  expect(h.texts(view, '[data-id="workload-loading"]')).toEqual([''])
  expect(h.rows(view)).toEqual([])

  await h.settle()

  expect(h.texts(view, '[data-id="workload-loading"]')).toEqual([])
  expect(h.rows(view)).toEqual(ROWS)
})

it('waits for the shared statuses instead of asking for every issue', async () => {
  h.setStatuses([])
  const view = h.mountView()
  await h.settle()

  expect(h.texts(view, '[data-id="workload-loading"]')).toEqual([''])
  expect(h.server.asked(h.viewer, tracker.class.Issue)).toEqual([])

  h.setStatuses(h.server.statuses)
  await h.settle()
  expect(h.rows(view)).toEqual(ROWS)
  expect(h.server.asked(h.viewer, tracker.class.Issue)).toEqual([{ space: PROJECT, status: { $nin: [DONE] } }])
})

it('shows an empty workload for an archived selected project', async () => {
  h.server.projects[0].archived = true
  h.refreshProjects()
  const view = await shown()

  expect(h.texts(view, '[data-id="workload-loading"]')).toEqual([])
  expect(h.texts(view, '[data-id="workload-empty"]')).toEqual(['No workload to show'])
  expect(h.rows(view)).toEqual([])
  expect(h.server.asked(h.viewer, tracker.class.Issue)).toEqual([])
})

it('recalculates the capacity when the hours per day of the open project change', async () => {
  const view = await shown()
  expect(h.rows(view)?.[0].levels).toEqual(NORMAL)

  h.server.projects[0].hoursPerDay = 4
  h.refreshProjects()
  await h.settle()

  expect(h.rows(view)?.[0].hours).toEqual(HOURS_A)
  expect(h.rows(view)?.[0].levels).toEqual(['normal', 'overloaded', ...NORMAL.slice(2)])
})

it('clears the open workload when its project is archived without the HR model', async () => {
  h.destroy()
  h = createHarness({ hrModel: false })
  const view = await shown()
  expect(h.rows(view)).toEqual(ROWS)

  h.server.projects[0].archived = true
  h.refreshProjects()
  await h.settle()

  expect(h.texts(view, '[data-id="workload-loading"]')).toEqual([])
  expect(h.texts(view, '[data-id="workload-empty"]')).toEqual(['No workload to show'])
  expect(h.rows(view)).toEqual([])
})

it('says that loading takes long, hides incomplete sums and shows the cells after a late answer', async () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] })
  try {
    h.server.silent.add(hr.class.PublicHoliday)
    const view = await shown()
    expect(h.texts(view, '[data-id="workload-loading"]')).toEqual([''])

    jest.advanceTimersByTime(15_000)
    await h.settle()
    expect(h.texts(view, '[data-id="workload-loading"]')).toEqual([])
    expect(h.texts(view, '[data-id="workload-delayed"] .label-text')).toEqual([
      'Loading the workload is taking longer than expected or has failed. Reload the page to try again.'
    ])
    expect(h.rows(view)).toEqual([])

    h.server.silent.clear()
    h.server.touch(hr.class.PublicHoliday)
    await h.settle()
    expect(h.texts(view, '[data-id="workload-delayed"]')).toEqual([])
    expect(h.rows(view)).toEqual(ROWS)
  } finally {
    jest.useRealTimers()
  }
})

it('calculates again for a new day, another week and new data, and not for a tick of the clock', async () => {
  const calculator = h.calc()
  if (calculator === undefined) throw new Error('No workload calculator')
  const calculation = jest.spyOn(calculator, 'calculateWorkload')
  /** Whether the hours were calculated again since the last call. */
  const calculated = async (): Promise<boolean> => {
    await h.settle()
    const again = calculation.mock.calls.length > 0
    calculation.mockClear()
    return again
  }
  const view = await shown()
  expect(await calculated()).toBe(true)

  for (let seconds = 10; seconds <= 60; seconds += 10) h.tick(NOW + seconds * 1000)
  expect(await calculated()).toBe(false)
  view?.$set({ currentDate: new Date(NOW + 3_600_000) })
  expect(await calculated()).toBe(false)

  h.click(view, '[data-id="btnNextWeek"]')
  expect(await calculated()).toBe(true)
  h.server.touch(tracker.class.Issue)
  expect(await calculated()).toBe(true)
  h.tick(NOW + 86_400_000)
  expect(await calculated()).toBe(true)
  calculation.mockRestore()
})

it('moves the overdue work and the mark when Monday begins on the device', async () => {
  const view = await shown()
  h.tick(new Date(2026, 11, 6, 23, 59, 50).getTime())
  await h.settle()
  expect(h.rows(view)).toEqual(ROWS)
  h.tick(new Date(2026, 11, 7, 0, 0, 0).getTime())
  await h.settle()

  // The view still starts with week 49, which is over: its open work lies in week 50 now.
  expect(h.element(view, '[data-id="workload-week"].current')?.dataset.week).toBe('2026-W50')
  expect(h.rows(view)?.[0].hours).toEqual(['0h', '52h', '6h', '0h', '0h', '0h'])
})

it('says that there is no workload when the calculation gives no row', async () => {
  h.server.issues = h.server.issues.filter((it) => it.status === DONE || it.assignee === null)
  const view = await shown()

  expect(h.texts(view, '[data-id="workload-empty"]')).toEqual(['No workload to show'])
  expect(h.rows(view)).toEqual([])
})

it('a click on a cell opens the list of its issues at the cell, and the lines add up to the cell', async () => {
  const view = await shown()
  const cell = h.cell(view, PERSON_B, 0)

  h.click(view, CELL_B)
  await h.settle()

  expect(h.popups).toHaveLength(1)
  expect(h.popup(0)?.anchor).toBe(cell)
  expect(h.popup(0)?.props.person).toBe(PERSON_B)
  expect(h.popup(0)?.props.week).toEqual(WEEK_49)
  expect(h.popup(0)?.props.today).toEqual(new Date(2026, 11, 2))
  expect(h.popup(0)?.props.hours).toBeCloseTo(B_WEEK_49, 6)
  expect(h.popup(0)?.props.level).toBe('overloaded')
  const entries = h.popup(0)?.props.entries as Entry[] | undefined
  expect(entries?.map((entry) => [entry.issue, entry.doc?.identifier, entry.doc?.title])).toEqual([
    ['issue-b1', 'SYN-5', 'Synthetic issue B1'],
    ['issue-b2', 'SYN-6', 'Synthetic issue B2']
  ])

  const list = h.mountPopup()
  await h.settle()
  expect(h.lines(list)).toEqual({
    lines: [
      { identifier: 'SYN-5', title: 'Synthetic issue B1', href: 'http://localhost/#issue-b1', hours: '41h' },
      { identifier: 'SYN-6', title: 'Synthetic issue B2', href: 'http://localhost/#issue-b2', hours: '3.56h' }
    ],
    sum: '44.56h'
  })
  // The sum of the list is the number of the cell, and the lines add up to it.
  expect(h.lines(list)?.sum).toBe(h.hours(cell))
  expect(h.lines(list)?.lines.reduce((sum, line) => sum + Number(line.hours.replace('h', '')), 0)).toBeCloseTo(
    Number(h.hours(cell)?.replace('h', '')),
    2
  )
})

it('opens 100 projected issues with a cold link cache without per-issue reads and removes an issue on access loss', async () => {
  const base = h.server.issues.find((it) => it._id === 'issue-a1') as Issue
  h.server.issues = Array.from({ length: 100 }, (_, index) => ({
    ...base,
    _id: `issue-load-${index}` as Issue['_id'],
    identifier: `LOAD-${index}`,
    title: `Load issue ${index}`,
    estimation: 1
  }))
  const view = await shown()
  const readsBeforeOpening = h.server.calls.length

  const list = await openedList(view, CELL_A)

  expect(h.lines(list)?.lines).toHaveLength(100)
  expect(h.server.calls.slice(readsBeforeOpening)).toEqual([])

  h.server.issues[0].space = OTHER_PROJECT
  h.server.touch(tracker.class.Issue)
  await h.settle()

  expect(h.lines(list)?.lines).toHaveLength(99)
  expect(h.texts(list, '.identifier')).not.toContain('LOAD-0')
  expect(h.server.calls.slice(readsBeforeOpening).every((call) => typeof call.query._id !== 'string')).toBe(true)
})

it('the cell is a button: it takes the focus, leaves Enter to the browser and opens the list when it is activated', async () => {
  const view = await shown()
  const cell = h.cell(view, PERSON_A, 1)

  // What a browser needs to open a button with Enter. jsdom does not click a button on Enter by itself.
  expect(cell?.tagName).toBe('BUTTON')
  expect(cell?.getAttribute('type')).toBe('button')
  expect(cell?.getAttribute('tabindex')).toBeNull()
  expect(cell?.getAttribute('disabled')).toBeNull()
  cell?.focus()
  expect(document.activeElement).toBe(cell)
  expect(cell?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))).toBe(
    true
  )

  // The click a browser makes of Enter on a button.
  cell?.click()
  await h.settle()

  expect(h.popup(0)?.anchor).toBe(cell)
  expect(h.popup(0)?.props.person).toBe(PERSON_A)
  expect(h.popup(0)?.props.hours).toBe(40)
})

it('the list takes the focus when it opens and gives it back to the cell when it closes', async () => {
  const view = await shown()
  h.click(view, CELL_A)
  await h.settle()
  const cell = h.cell(view, PERSON_A, 0)

  const list = h.mountPopup()
  await h.settle()

  expect(document.activeElement).toBe(h.element(list, '[data-id="workload-list"]'))
  h.popup(0)?.onClose?.(undefined)
  expect(document.activeElement).toBe(cell)
})

it('moves by a week with the buttons of the header; today is off while the current week comes first', async () => {
  const view = await shown()
  expect(h.element(view, '[data-id="btnTodayWeek"]')?.hasAttribute('disabled')).toBe(true)

  h.click(view, '[data-id="btnNextWeek"]')
  await h.settle()

  expect(h.weeks(view)).toEqual(WEEKS_AFTER)
  expect(h.element(view, '[data-id="btnTodayWeek"]')?.hasAttribute('disabled')).toBe(false)
  expect(h.element(view, '[data-id="workload-week"].current')).toBeUndefined()

  h.click(view, '[data-id="btnPrevWeek"]')
  await h.settle()
  expect(h.weeks(view)).toEqual(WEEKS)

  h.click(view, '[data-id="btnNextWeek"]')
  await h.settle()
  h.click(view, '[data-id="btnTodayWeek"]')
  await h.settle()
  expect(h.weeks(view)).toEqual(WEEKS)
})

it('marks the column of the current week', async () => {
  const view = await shown()

  expect(h.element(view, '[data-id="workload-week"].current')?.dataset.week).toBe('2026-W49')
  expect(h.texts(view, 'td.current [data-id="workload-cell"]')).toHaveLength(2)
})

it('loads another project when the space changes and ends the list of the earlier one', async () => {
  const view = await shown()
  h.click(view, CELL_A)
  await h.settle()
  expect(h.popups).toHaveLength(1)

  view?.$set({ space: OTHER_PROJECT })
  await h.settle()

  expect(h.closedPopups()).toBe(1)
  expect(h.server.asked(h.viewer, tracker.class.Project)).toEqual([])
  // The shared active projects do not include a project the viewer cannot read, so no issue is asked for.
  expect(h.server.asked(h.viewer, tracker.class.Issue)).toEqual([{ space: PROJECT, status: { $nin: [DONE] } }])
  expect(h.texts(view, '[data-id="workload-empty"]')).toEqual(['No workload to show'])
})

it('ends its queries and its list with the view', async () => {
  const view = await shown()
  h.click(view, CELL_A)
  await h.settle()
  expect(h.server.subscriptions.filter((it) => it.active)).toHaveLength(3)
  expect(h.storeSubscriptions()).toBe(2)

  view?.$destroy()

  expect(h.closedPopups()).toBe(1)
  expect(h.server.subscriptions.filter((it) => it.active)).toEqual([])
  expect(h.storeSubscriptions()).toBe(0)
})

it('shows the German texts of the language files', async () => {
  h.destroy()
  h = createHarness({ language: 'de' })
  const view = await shown()
  h.click(view, CELL_B)
  await h.settle()
  const list = h.mountPopup()
  await h.settle()

  expect(h.texts(view, '.heading-medium-20')).toEqual(['Auslastung'])
  expect(h.texts(view, '[data-id="workload-project-only"]')).toEqual(['Stunden nur für dieses Projekt'])
  expect(h.texts(view, '[data-id="workload-week"] .label')).toEqual([
    'KW 49',
    'KW 50',
    'KW 51',
    'KW 52',
    'KW 53',
    'KW 1'
  ])
  expect(h.cell(view, PERSON_B, 0)?.textContent?.trim()).toMatch(/^44[.,]56h\s+Überlastet$/)
  expect(h.texts(list, '[data-id="workload-list-level"]')).toEqual(['Überlastet'])
  expect(h.texts(list, '[data-id="workload-list-sum"] .label-text')).toEqual(['Summe', '44.56h'])
  expect(h.lines(list)?.sum).toBe('44.56h')
})

/** The lines of the list of person B in week 49 while both issues of B are open. */
const LINES_B_WEEK_49 = [
  { identifier: 'SYN-5', title: 'Synthetic issue B1', href: 'http://localhost/#issue-b1', hours: '41h' },
  { identifier: 'SYN-6', title: 'Synthetic issue B2', href: 'http://localhost/#issue-b2', hours: '3.56h' }
]

/** An issue of the synthetic stock, by the name of its id: the object the server has. */
function issueOf (name: string): Issue | undefined {
  return h.issues.find((it) => it._id === `issue-${name}`)
}

/** Opens the list of the first cell a selector matches and mounts the list, as the popup layer does. */
async function openedList (view: Mounted | undefined, selector: string): Promise<Mounted | undefined> {
  h.click(view, selector)
  await h.settle()
  const list = h.mountPopup()
  await h.settle()
  return list
}

/** Closes every issue of a person on the server, as somebody does while the list of a cell is open. */
function closeIssuesOf (person: string): void {
  for (const issue of h.server.issues) {
    if (issue.assignee === person) issue.status = DONE
  }
}

describe('a list that is open while the queries answer again', () => {
  /** What happens to B1 while the list of its cell is open: the query has it no more after both. */
  const GONE = [
    {
      name: 'is closed',
      change: (issue: Issue) => {
        issue.status = DONE
      }
    },
    {
      name: 'moves to a project the viewer may not read',
      change: (issue: Issue) => {
        issue.space = OTHER_PROJECT
      }
    }
  ]

  it.each(GONE)(
    'an issue that $name leaves the lines of the list, and its hours and level follow the cell',
    async ({ change }) => {
      const view = await shown()
      h.showUnrelatedTooltip()
      const list = await openedList(view, CELL_B)
      expect(h.modalTypes()).toEqual(['tooltip', 'popup'])
      expect(h.lines(list)).toEqual({ lines: LINES_B_WEEK_49, sum: '44.56h' })
      expect(h.texts(list, '[data-id="workload-list-level"]')).toEqual(['Overloaded'])

      // The Live Query asks again after B1 changed; its answer has B1 no more.
      change(issueOf('b1') as Issue)
      h.server.touch(tracker.class.Issue)
      await h.settle()

      // The cell counts B1 no more.
      expect(h.hours(h.cell(view, PERSON_B, 0))).toBe('3.56h')
      // The list stays open and shows the cell as it is now.
      expect(h.closedPopups()).toBe(0)
      expect(h.lines(list)).toEqual({ lines: [LINES_B_WEEK_49[1]], sum: '3.56h' })
      expect(h.texts(list, '[data-id="workload-list-level"]')).toEqual([])
    }
  )

  it('shows an issue of the list as the stock has it now, also when its hours stay', async () => {
    const view = await shown()
    const list = await openedList(view, CELL_B)

    // B1 gets another title. Its hours stay, so the cell stays as it is.
    const b1 = issueOf('b1') as Issue
    b1.title = 'Renamed issue B1'
    h.server.touch(tracker.class.Issue)
    await h.settle()

    expect(h.hours(h.cell(view, PERSON_B, 0))).toBe('44.56h')
    expect(h.closedPopups()).toBe(0)
    expect(h.lines(list)?.lines[0]).toEqual({
      identifier: 'SYN-5',
      title: 'Renamed issue B1',
      href: 'http://localhost/#issue-b1',
      hours: '41h'
    })
  })

  it('keeps the list as it is while an answer leaves its cell alone', async () => {
    const view = await shown()
    const list = await openedList(view, CELL_B)

    // A2 is the issue of person A in week 50; it has nothing to do with the list of B in week 49.
    const a2 = issueOf('a2') as Issue
    a2.estimation = 30
    h.server.touch(tracker.class.Issue)
    await h.settle()

    expect(h.hours(h.cell(view, PERSON_A, 1))).toBe('30h')
    expect(h.closedPopups()).toBe(0)
    expect(h.lines(list)).toEqual({ lines: LINES_B_WEEK_49, sum: '44.56h' })
  })

  it('ends the list when its row is gone: a person without an open issue has no cell any more', async () => {
    const view = await shown()
    await openedList(view, CELL_A)
    expect(h.popups).toHaveLength(1)

    closeIssuesOf(PERSON_A)
    h.server.touch(tracker.class.Issue)
    await h.settle()

    expect(h.rows(view)?.map((row) => row.person)).toEqual([PERSON_B])
    expect(h.closedPopups()).toBe(1)
  })

  it('ends the list when its cell moves to another row, and gives the focus back to the cell', async () => {
    const view = await shown()
    const list = await openedList(view, CELL_B)
    expect(document.activeElement).toBe(h.element(list, '[data-id="workload-list"]'))

    // The row of A is gone, so the row of B moves up: the popup would stay where the cell was.
    closeIssuesOf(PERSON_A)
    h.server.touch(tracker.class.Issue)
    await h.settle()

    expect(h.rows(view)?.map((row) => row.person)).toEqual([PERSON_B])
    expect(h.closedPopups()).toBe(1)
    expect(document.activeElement).toBe(h.cell(view, PERSON_B, 0))
  })

  it('ends the list of a cell when another cell is activated', async () => {
    const view = await shown()
    await openedList(view, CELL_A)

    h.click(view, CELL_B)
    await h.settle()

    expect(h.closedPopups()).toBe(1)
    expect(h.popups).toHaveLength(2)
    expect(h.popup(1)?.props.person).toBe(PERSON_B)
  })
})

/** Leaves one open issue on the server: person A has `hours` to do on an issue due on the Friday of a week. */
function oneOpenIssue (hours: number, week: number): void {
  const issue = issueOf('a1') as Issue
  issue.estimation = hours
  // A date without a time, as the date picker stores it. `week` counts from week 49 of 2026, the week of today.
  issue.dueDate = Date.UTC(2026, 10, 30 + week * 7 + 4, 12)
  h.server.issues = [issue]
}

/** What a row shows: its hours per week and its levels per week. */
const NO_HOURS = ['0h', '0h', '0h', '0h', '0h', '0h']

describe('the view moves by weeks', () => {
  it('keeps the hours of a week: work that is overdue lies in the week of today, wherever the view starts', async () => {
    oneOpenIssue(8, 0)
    const view = await shown()

    // Week 49 is the week of today. The issue is due on its Friday and is still open, so its 8 hours are there.
    expect(h.weeks(view)).toEqual(WEEKS)
    expect(h.rows(view)).toEqual([{ person: PERSON_A, hours: ['8h', ...NO_HOURS.slice(1)], levels: NORMAL }])

    h.click(view, '[data-id="btnNextWeek"]')
    await h.settle()

    // Week 50 is in view again, with the same stock: it has no hours, as before.
    expect(h.weeks(view)).toEqual(WEEKS_AFTER)
    expect(h.rows(view)).toEqual([{ person: PERSON_A, hours: NO_HOURS, levels: NORMAL }])
  })

  it('counts work that is due before the week of today as overdue there, also when the view starts before it', async () => {
    oneOpenIssue(8, -1)
    const view = await shown()

    // Due in week 48, which is over: the 8 hours are overdue and lie in week 49, the week of today.
    expect(h.rows(view)).toEqual([{ person: PERSON_A, hours: ['8h', ...NO_HOURS.slice(1)], levels: NORMAL }])

    h.click(view, '[data-id="btnPrevWeek"]')
    await h.settle()

    // Week 48 comes first now. It lies before the week of today and takes no hours; the 8 hours stay in week 49.
    expect(h.weeks(view)).toEqual(['2026-W48', '2026-W49', '2026-W50', '2026-W51', '2026-W52', '2026-W53'])
    expect(h.rows(view)).toEqual([{ person: PERSON_A, hours: ['0h', '8h', '0h', '0h', '0h', '0h'], levels: NORMAL }])
  })

  it('shows six weeks from the week of the current date, also when the window ends before the week of today', async () => {
    const view = await shown()

    // Six weeks back: the window runs from week 43 to week 48 and has the week of today no more.
    for (let week = 0; week < 6; week++) {
      h.click(view, '[data-id="btnPrevWeek"]')
      await h.settle()
    }
    expect(h.weeks(view)).toEqual(['2026-W43', '2026-W44', '2026-W45', '2026-W46', '2026-W47', '2026-W48'])
    expect(h.rows(view)).toEqual([
      { person: PERSON_A, hours: NO_HOURS, levels: NORMAL },
      { person: PERSON_B, hours: NO_HOURS, levels: NORMAL }
    ])
    expect(h.element(view, '[data-id="workload-week"].current')).toBeUndefined()

    // Back to today: the view is the one it was.
    h.click(view, '[data-id="btnTodayWeek"]')
    await h.settle()
    expect(h.weeks(view)).toEqual(WEEKS)
    expect(h.rows(view)).toEqual(ROWS)
  })
})

/** Puts three issues of person B on the server: one hour each, over three working days of which one lies in week 49. */
function thirdsOfAnHour (): void {
  const base = issueOf('b1') as Issue
  h.server.issues = [
    ...h.server.issues.filter((it) => it.assignee !== PERSON_B),
    ...['t1', 't2', 't3'].map(
      (name, index): Issue => ({
        ...base,
        _id: `issue-${name}` as Issue['_id'],
        identifier: `SYN-T${index + 1}`,
        title: `Third ${index + 1}`,
        estimation: 1,
        // From the Friday of week 49 to the Tuesday of the week after: three working days.
        startDate: Date.UTC(2026, 11, 4, 12),
        dueDate: Date.UTC(2026, 11, 8, 12)
      })
    )
  ]
}

/** Hours as text, in hundredths: the lines of a list and its sum as they are written. */
const hundredths = (hours: string | undefined): number => Math.round(Number(hours?.replace('h', '')) * 100)

describe('the lines of a list and the sum of its cell', () => {
  it('add up to the sum as it is written when every line has to be rounded', async () => {
    thirdsOfAnHour()
    const view = await shown()

    // A third of an hour three times: the cell has their sum.
    expect(h.hours(h.cell(view, PERSON_B, 0))).toBe('1h')

    const list = await openedList(view, CELL_B)
    const written = h.lines(list)

    // The lines add up to the sum exactly as they are written, not only nearly.
    expect(written?.lines.map((line) => hundredths(line.hours)).reduce((sum, value) => sum + value, 0)).toBe(
      hundredths(written?.sum)
    )
    expect(written).toEqual({
      lines: [
        { identifier: 'SYN-T1', title: 'Third 1', href: 'http://localhost/#issue-t1', hours: '0.34h' },
        { identifier: 'SYN-T2', title: 'Third 2', href: 'http://localhost/#issue-t2', hours: '0.33h' },
        { identifier: 'SYN-T3', title: 'Third 3', href: 'http://localhost/#issue-t3', hours: '0.33h' }
      ],
      sum: '1h'
    })
  })
})
