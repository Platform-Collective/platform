/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import hr from '@hcengineering/hr'
import task from '@hcengineering/task'
import tracker from '@hcengineering/tracker'
import {
  DERIVED_PROJECT,
  DONE,
  OTHER_PROJECT,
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
async function opened(mode: string): Promise<Mounted | undefined> {
  const team = h.mountTeam()
  await h.settle()
  h.selectProject(PROJECT)
  await h.settle()
  h.selectMode(team, mode)
  await h.settle()
  return team
}

it('offers the workload view for an active tracker project before its breadcrumb has loaded', async () => {
  const release = h.holdProject(PROJECT)
  const team = h.mountTeam()
  await h.settle()
  h.selectProject(PROJECT)
  await h.settle()

  expect(h.modes(team)).toEqual([
    ['agenda', 'Agenda'],
    ['calendar', 'Calendar'],
    ['workload', 'Workload']
  ])

  release()
  await h.settle()
  expect(h.modes(team)).toEqual([
    ['agenda', 'Agenda'],
    ['calendar', 'Calendar'],
    ['workload', 'Workload']
  ])
})

it('falls back to the agenda while the active-project store is initially empty', async () => {
  const projects = h.server.projects
  h.server.projects = []
  h.refreshProjects()
  const team = h.mountTeam()
  await h.settle()
  h.selectProject(PROJECT)
  await h.settle()

  expect(h.modes(team)).toEqual([
    ['agenda', 'Agenda'],
    ['calendar', 'Calendar']
  ])
  expect(h.texts(team, '[data-id="agenda-view"]')).toEqual([''])
  expect(h.texts(team, '[data-id="workload-empty"]')).toEqual([])

  h.server.projects = projects
  h.refreshProjects()
  await h.settle()
  expect(h.modes(team)).toEqual([
    ['agenda', 'Agenda'],
    ['calendar', 'Calendar'],
    ['workload', 'Workload']
  ])
  expect(h.texts(team, '[data-id="agenda-view"]')).toEqual([''])
})

it('keeps the workload view while switching directly between two tracker projects', async () => {
  const other = h.server.projects.find((project) => project._id === OTHER_PROJECT)
  if (other === undefined) throw new Error('No other project')
  other.members = [h.viewer.uuid]
  h.refreshProjects()
  const team = await opened('workload')
  const release = h.holdProject(OTHER_PROJECT)

  h.selectProject(OTHER_PROJECT)
  await h.settle()

  expect(h.texts(team, '[data-id="agenda-view"]')).toEqual([])
  expect(h.element(team, '[data-id="workload-view"]')).toBeDefined()
  expect(h.modes(team)).toEqual([
    ['agenda', 'Agenda'],
    ['calendar', 'Calendar'],
    ['workload', 'Workload']
  ])

  release()
  await h.settle()
  expect(h.element(team, '[data-id="workload-view"]')).toBeDefined()
})

it('offers the workload view for a class derived from a tracker project', async () => {
  h.server.projects[0]._class = DERIVED_PROJECT
  const team = await opened('workload')

  expect(h.modes(team)).toEqual([
    ['agenda', 'Agenda'],
    ['calendar', 'Calendar'],
    ['workload', 'Workload']
  ])
  expect(h.rows(team)).toHaveLength(2)
})

it('falls back to the agenda when the selected project is not a tracker project', async () => {
  const team = await opened('workload')
  const other = h.server.projects.find((project) => project._id === OTHER_PROJECT)
  if (other === undefined) throw new Error('No other project')
  other._class = task.class.Project as unknown as typeof tracker.class.Project

  h.selectProject(OTHER_PROJECT)
  await h.settle()

  expect(h.modes(team)).toEqual([
    ['agenda', 'Agenda'],
    ['calendar', 'Calendar']
  ])
  expect(h.texts(team, '[data-id="agenda-view"]')).toEqual([''])
  expect(h.texts(team, '[data-id="workload-view"]')).toEqual([])
})

it('ignores a late tracker project answer after another kind of project was selected', async () => {
  const release = h.holdProject(PROJECT)
  const other = h.server.projects.find((project) => project._id === OTHER_PROJECT)
  if (other === undefined) throw new Error('No other project')
  other._class = task.class.Project as unknown as typeof tracker.class.Project
  const team = h.mountTeam()
  await h.settle()
  h.selectProject(PROJECT)
  await h.settle()
  h.selectProject(OTHER_PROJECT)
  await h.settle()

  release()
  await h.settle()
  expect(h.modes(team)).toEqual([
    ['agenda', 'Agenda'],
    ['calendar', 'Calendar']
  ])
  expect(h.texts(team, '[data-id="agenda-view"]')).toEqual([''])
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

it('asks only the three queries of the store for the chosen project, and ends them when the view is left', async () => {
  const team = await opened('workload')

  expect(h.server.calls.map((call) => call._class)).toEqual([
    hr.class.Department,
    hr.class.PublicHoliday,
    tracker.class.Issue
  ])
  expect(h.server.asked(h.viewer, tracker.class.Issue)).toEqual([{ space: PROJECT, status: { $nin: [DONE] } }])

  h.selectMode(team, 'agenda')
  await h.settle()

  expect(h.server.subscriptions.filter((it) => it.active)).toEqual([])
  expect(h.texts(team, '[data-id="workload-cell"]')).toEqual([])
})
