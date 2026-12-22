/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import hr from '@hcengineering/hr'
import tracker from '@hcengineering/tracker'
import {
  DONE,
  PERSON_A,
  PERSON_B,
  PROJECT,
  createHarness,
  type Mounted,
  type WorkloadHarness
} from './workload-view-harness'

/**
 * The team planner as the user opens it: the real `Team.svelte`, and behind the workload mode the real view with the
 * real data store and the real calculation. A closed issue brings no hours; the viewer sees only what the server
 * delivers for the project.
 */

/** The columns: the current week and the five weeks after. */
const WEEK_COUNT = 6
const NORMAL = ['normal', 'normal', 'normal', 'normal', 'normal', 'normal']
/** Person A: 12 hours in the current week, 40 in the next, 6 in the week after. */
const HOURS_A = ['12h', '40h', '6h', '0h', '0h', '0h']
/** Person B: 41 hours and 8 over four of nine days in the current week, 8 over five of nine days in the next. */
const HOURS_B = ['44.56h', '4.44h', '0h', '0h', '0h', '0h']

let h: WorkloadHarness

// The planner starts at today; the stock lies relative to the current week.
beforeEach(() => {
  h = createHarness({ now: Date.now() })
})

afterEach(() => {
  h.destroy()
})

/** Opens the team planner, chooses the project and a mode. */
async function opened (mode: string): Promise<Mounted | undefined> {
  const team = h.mountTeam()
  await h.settle()
  h.selectProject(PROJECT)
  h.selectMode(team, mode)
  await h.settle()
  return team
}

it('offers the workload view beside the agenda and the calendar', async () => {
  const team = h.mountTeam()
  await h.settle()

  expect(h.modes(team)).toEqual([
    ['agenda', 'Agenda'],
    ['calendar', 'Calendar'],
    ['workload', 'Workload']
  ])
})

it('shows the hours of every person and week as the calculation gives them, and the closed issue brings none', async () => {
  const team = await opened('workload')

  // The 30 hours of the closed issue A3 are not there; the 5 hours without a person and the 50 hours of the
  // other project are in no row.
  expect(h.rows(team)).toEqual([
    { person: PERSON_A, hours: HOURS_A, levels: NORMAL },
    { person: PERSON_B, hours: HOURS_B, levels: ['overloaded', ...NORMAL.slice(1)] }
  ])
  expect(h.weeks(team)).toEqual(h.weekLabels(h.now))
  expect(h.weeks(team)).toHaveLength(WEEK_COUNT)
})

it('asks only the five queries of the store for the chosen project, and ends them when the view is left', async () => {
  const team = await opened('workload')

  expect(h.server.calls.map((call) => call._class)).toEqual([
    hr.class.Department,
    hr.class.PublicHoliday,
    tracker.class.Project,
    tracker.class.IssueStatus,
    tracker.class.Issue
  ])
  expect(h.server.asked(h.viewer, tracker.class.Issue)).toEqual([
    { space: { $in: [PROJECT] }, status: { $nin: [DONE] } }
  ])

  h.selectMode(team, 'agenda')
  await h.settle()

  expect(h.server.subscriptions.filter((it) => it.active)).toEqual([])
  expect(h.texts(team, '[data-id="workload-cell"]')).toEqual([])
})
