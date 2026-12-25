// SPDX-License-Identifier: EPL-2.0

import type { Person } from '@hcengineering/contact'
import type { AccountUuid, Class, Doc, FindResult, Ref } from '@hcengineering/core'
import hr, { type Department, type PublicHoliday } from '@hcengineering/hr'
import task from '@hcengineering/task'
import tracker, { type Issue, type IssueStatus, type Project, type WorkingDaysConfig } from '@hcengineering/tracker'
import { calculateWorkload, resolveWorkloadCalendar } from '../workload/calc'
import { resolveWorkloadCalendars, type WorkloadHolidays } from '../workload/calendar'
import {
  WORKLOAD_DELAY_MS,
  WorkloadDataStore,
  closedStatuses,
  workloadIssuesQuery,
  type WorkloadData
} from '../workload/data'
import {
  FakeServer,
  settle,
  type FakeAccount,
  type FakeDepartment,
  type FakeHoliday,
  type FakeIssue,
  type FakeProject,
  type FakeStatus,
  modelStatus
} from './workload-server'

jest.mock('@hcengineering/tracker-resources', () => ({
  ...jest.requireActual('../../../tracker-resources/src/components/gantt/lib/hr-holidays')
}))

const P1 = 'p1' as Ref<Project>
const P2 = 'p2' as Ref<Project>
const P3 = 'p3' as Ref<Project>
const OPEN = 'open' as Ref<IssueStatus>
const DONE = 'done' as Ref<IssueStatus>
const CANCELED = 'canceled' as Ref<IssueStatus>
/** Wednesday of week 49 of 2026 (30 November to 6 December). */
const NOW = Date.UTC(2026, 11, 2, 12)

const ANNA = account('anna')
const BEN = account('ben')

function account (name: string): FakeAccount {
  return {
    uuid: `${name}-account` as AccountUuid,
    person: name as Ref<Person>
  }
}

function project (
  _id: Ref<Project>,
  members: FakeAccount[],
  calendar: Pick<FakeProject, 'workingDaysConfig' | 'hoursPerDay'> = {}
): FakeProject {
  return {
    _id,
    _class: tracker.class.Project,
    space: _id,
    name: String(_id),
    archived: false,
    ...calendar,
    members: members.map((it) => it.uuid)
  }
}

function issue (_id: string, space: Ref<Project>, fields: Partial<FakeIssue> = {}): FakeIssue {
  const stored: FakeIssue = {
    _id: _id as Ref<Issue>,
    _class: tracker.class.Issue,
    space,
    status: fields.status ?? OPEN,
    estimation: fields.estimation ?? 0,
    reportedTime: fields.reportedTime ?? 0,
    ...fields
  }
  return stored
}

function department (_id: string, parent?: string): FakeDepartment {
  const stored: FakeDepartment = { _id: _id as Ref<Department>, _class: hr.class.Department }
  if (parent !== undefined) stored.parent = parent as Ref<Department>
  return stored
}

function holiday (_id: string, date: number, department: string): FakeHoliday {
  const stored: FakeHoliday = {
    _id: _id as Ref<PublicHoliday>,
    _class: hr.class.PublicHoliday,
    date: {
      year: new Date(date).getUTCFullYear(),
      month: new Date(date).getUTCMonth(),
      day: new Date(date).getUTCDate(),
      offset: 0
    },
    department: department as Ref<Department>
  }
  return stored
}

function ids (projects: readonly Project[]): Array<Ref<Project>> {
  return projects.map((it) => it._id)
}

function availableProjects (server: FakeServer, account: FakeAccount): Map<Ref<Project>, Project> {
  return new Map(
    server.projects
      .filter((project) => !project.archived && server.mayRead(account, project as unknown as Doc))
      .map((project) => [project._id, project as unknown as Project])
  )
}

function opened (
  server: FakeServer,
  account: FakeAccount,
  projects: ReadonlyArray<Ref<Project>>,
  hrModel = true
): WorkloadDataStore {
  const store = new WorkloadDataStore(
    {
      issues: server.client(account),
      departments: server.client(account),
      holidays: server.client(account)
    },
    hrModel,
    () => {}
  )
  store.start()
  store.setAvailableProjects(availableProjects(server, account))
  store.setStatuses(server.statuses)
  store.setProjects(projects)
  return store
}

const ROOT = 'root'
const TEAM = 'team'

/** A server with a company calendar: the root has a holiday, and the team below it another one. */
function calendarServer (): FakeServer {
  const server = new FakeServer()
  server.departments = [department(ROOT), department(TEAM, ROOT)]
  server.holidays = [holiday('h-root', Date.UTC(2026, 11, 8), ROOT), holiday('h-team', Date.UTC(2026, 11, 9), TEAM)]
  return server
}

describe('workload queries', () => {
  it('asks for the issues of the scope without the closing statuses', () => {
    expect(workloadIssuesQuery([P1, P2], [DONE])).toEqual({ space: { $in: [P1, P2] }, status: { $nin: [DONE] } })
  })

  it('asks for every issue of the scope while no status closes', () => {
    expect(workloadIssuesQuery([P1], [])).toEqual({ space: { $in: [P1] } })
  })

  it('closing statuses are those won or lost', () => {
    const statuses = [
      modelStatus('a', task.statusCategory.Won),
      modelStatus('b', task.statusCategory.Lost),
      modelStatus('c', task.statusCategory.Active)
    ]
    expect(closedStatuses(statuses)).toEqual(['a', 'b'])
  })
})

// The model gives the root department the id `hr.ids.Head` (see the HR migration); the tests name it.
const modelHead = hr.ids.Head
beforeAll(() => {
  hr.ids.Head = ROOT as Ref<Department>
})
afterAll(() => {
  hr.ids.Head = modelHead
})

describe('WorkloadDataStore', () => {
  it('asks three queries, however many projects and issues there are', async () => {
    const server = new FakeServer()
    for (const id of [P1, P2, P3]) {
      server.projects.push(project(id, [ANNA]))
      server.statuses.push(modelStatus(`${id}-open`, task.statusCategory.Active))
      for (let index = 0; index < 12; index++) {
        server.issues.push(issue(`${id}-${index}`, id, { estimation: 1, dueDate: NOW }))
      }
    }
    const store = opened(server, ANNA, [P1, P2, P3])
    await settle()
    expect(server.calls.map((call) => call._class)).toEqual([
      hr.class.Department,
      hr.class.PublicHoliday,
      tracker.class.Issue
    ])
    expect(store.snapshot.state).toBe('ready')
    expect(store.snapshot.issues).toHaveLength(36)
  })

  it('asks for the issues in the scope of the projects the server returned', async () => {
    const server = new FakeServer()
    server.projects.push(project(P1, [ANNA]), project(P2, [ANNA]))
    const store = opened(server, ANNA, [P1, P2])
    expect(store.snapshot.state).toBe('loading')
    await settle()
    expect(server.asked(ANNA, tracker.class.IssueStatus)).toEqual([])
    expect(server.asked(ANNA, tracker.class.Project)).toEqual([])
    expect(server.asked(ANNA, tracker.class.Issue)).toEqual([{ space: { $in: [P1, P2] } }])
  })

  it('waits for the shared statuses before asking for issues', async () => {
    const server = new FakeServer()
    server.projects.push(project(P1, [ANNA]))
    server.issues.push(issue('one', P1, { estimation: 5 }))
    const store = opened(server, ANNA, [P1])
    await settle()

    expect(store.snapshot.state).toBe('loading')
    expect(server.asked(ANNA, tracker.class.Issue)).toEqual([])

    server.statuses.push(modelStatus(OPEN, task.statusCategory.Active), modelStatus(DONE, task.statusCategory.Won))
    store.setStatuses(server.statuses)
    await settle()
    expect(server.asked(ANNA, tracker.class.Issue)).toEqual([
      { space: { $in: [P1] }, status: { $nin: [DONE] } }
    ])
    expect(store.snapshot.state).toBe('ready')
  })

  it('is ready without issues when the selected project is archived', async () => {
    const server = new FakeServer()
    const archived = project(P1, [ANNA])
    archived.archived = true
    server.projects.push(archived)
    server.statuses.push(modelStatus(OPEN, task.statusCategory.Active))
    server.issues.push(issue('one', P1, { estimation: 5 }))
    const store = opened(server, ANNA, [P1])
    await settle()

    expect(store.snapshot.state).toBe('ready')
    expect(store.snapshot.projects).toEqual([])
    expect(store.snapshot.issues).toEqual([])
    expect(server.asked(ANNA, tracker.class.Issue)).toEqual([])
  })

  it('loads only the issue fields used by the calculation and the list', async () => {
    const server = new FakeServer()
    server.projects.push(project(P1, [ANNA]))
    opened(server, ANNA, [P1])
    await settle()

    expect(server.calls.find((call) => call._class === tracker.class.Issue)?.options).toEqual({
      projection: {
        _id: 1,
        _class: 1,
        space: 1,
        status: 1,
        assignee: 1,
        estimation: 1,
        reportedTime: 1,
        startDate: 1,
        dueDate: 1,
        parents: 1,
        identifier: 1,
        title: 1
      }
    })
  })

  it('reports loading until every query has answered', async () => {
    const server = new FakeServer()
    server.projects.push(project(P1, [ANNA]))
    const changes: WorkloadData[] = []
    const store = new WorkloadDataStore(
      {
        issues: server.client(ANNA),
        departments: server.client(ANNA),
        holidays: server.client(ANNA)
      },
      true,
      (data) => {
        changes.push(data)
      }
    )
    store.start()
    store.setAvailableProjects(availableProjects(server, ANNA))
    store.setStatuses(server.statuses)
    store.setProjects([P1])
    expect(changes[changes.length - 1].state).toBe('loading')
    await settle()
    expect(changes[changes.length - 1].state).toBe('ready')
    expect(store.snapshot.state).toBe('ready')
  })

  it('loads nothing for an empty choice', async () => {
    const server = new FakeServer()
    server.projects.push(project(P1, [ANNA]))
    const store = opened(server, ANNA, [])
    await settle()
    expect(server.calls.map((call) => call._class)).toEqual([hr.class.Department, hr.class.PublicHoliday])
    expect(store.snapshot.state).toBe('ready')
    expect(store.snapshot.projects).toEqual([])
  })

  it('keeps the order of the choice and drops what the server left out', async () => {
    const server = new FakeServer()
    server.projects.push(project(P1, [ANNA]), project(P3, [ANNA]))
    const store = opened(server, ANNA, [P3, P1, P2])
    await settle()
    expect(ids(store.snapshot.projects)).toEqual([P3, P1])
    expect(server.asked(ANNA, tracker.class.Issue)).toEqual([{ space: { $in: [P3, P1] } }])
  })

  it('asks again when the choice changes, and ignores the ended queries', async () => {
    const server = new FakeServer()
    server.projects.push(project(P1, [ANNA]), project(P2, [ANNA]))
    server.issues.push(issue('one', P1, { estimation: 5 }), issue('two', P2, { estimation: 7 }))
    const store = opened(server, ANNA, [P1])
    await settle()
    const oldIssueQuery = server.subscriptions.find((it) => it._class === tracker.class.Issue)
    expect(oldIssueQuery).toBeDefined()
    store.setProjects([P2])
    expect(store.snapshot.state).toBe('loading')
    expect(store.snapshot.projects).toEqual([])
    // An answer of the ended query arrives late, first while the new queries have not answered yet. It belongs to
    // a project that is no longer chosen, so it is dropped both times.
    const late = [issue('late', P1, { estimation: 100 })] as unknown as FindResult<Doc>
    void oldIssueQuery?.callback(late)
    expect(store.snapshot.issues).toEqual([])
    await settle()
    expect(ids(store.snapshot.projects)).toEqual([P2])
    expect(store.snapshot.issues.map((it) => it._id)).toEqual(['two'])
    void oldIssueQuery?.callback(late)
    expect(store.snapshot.issues.map((it) => it._id)).toEqual(['two'])
  })

  it('drops the issues of the earlier scope at once when the server returns other projects', async () => {
    const server = new FakeServer()
    server.projects.push(project(P1, [ANNA]), project(P2, [ANNA]))
    server.issues.push(issue('one', P1, { estimation: 5 }), issue('two', P2, { estimation: 7 }))
    const store = opened(server, ANNA, [P1, P2])
    await settle()
    expect(store.snapshot.issues.map((it) => it._id).sort()).toEqual(['one', 'two'])
    // P2 is no longer returned, as after the account lost the membership of it.
    server.projects = [server.projects[0]]
    store.setAvailableProjects(availableProjects(server, ANNA))
    await Promise.resolve()
    expect(ids(store.snapshot.projects)).toEqual([P1])
    expect(store.snapshot.issues).toEqual([])
    expect(store.snapshot.state).toBe('loading')
    await settle()
    expect(store.snapshot.issues.map((it) => it._id)).toEqual(['one'])
    expect(store.snapshot.state).toBe('ready')
  })

  it('asks nothing again while the choice is the same', async () => {
    const server = new FakeServer()
    server.projects.push(project(P1, [ANNA]))
    const store = opened(server, ANNA, [P1])
    await settle()
    const before = server.calls.length
    store.setProjects([P1])
    await settle()
    expect(server.calls).toHaveLength(before)
  })

  it('follows a change of the issues', async () => {
    const server = new FakeServer()
    server.projects.push(project(P1, [ANNA]))
    const first = issue('one', P1, { estimation: 5 })
    server.issues.push(first)
    const store = opened(server, ANNA, [P1])
    await settle()
    expect(store.snapshot.issues[0].estimation).toBe(5)
    first.estimation = 9
    server.touch(tracker.class.Issue)
    await settle()
    expect(store.snapshot.issues[0].estimation).toBe(9)
  })

  it('without the HR model asks nothing of HR and has no holidays', async () => {
    const server = calendarServer()
    server.projects.push(project(P1, [ANNA]))
    const store = opened(server, ANNA, [P1], false)
    await settle()
    expect(server.calls.map((call) => call._class)).toEqual([tracker.class.Issue])
    expect(store.snapshot.state).toBe('ready')
    expect(store.snapshot.calendars).toEqual([{ workingDaysConfig: undefined, hoursPerDay: undefined, holidays: [] }])
    expect(store.snapshot.rootHolidays).toEqual([])
  })

  it('stop ends every query', async () => {
    const server = calendarServer()
    server.projects.push(project(P1, [ANNA]))
    const changes: WorkloadData[] = []
    const store = new WorkloadDataStore(
      {
        issues: server.client(ANNA),
        departments: server.client(ANNA),
        holidays: server.client(ANNA)
      },
      true,
      (data) => {
        changes.push(data)
      }
    )
    store.start()
    store.setAvailableProjects(availableProjects(server, ANNA))
    store.setStatuses(server.statuses)
    store.setProjects([P1])
    await settle()
    store.stop()
    expect(server.subscriptions.every((it) => !it.active)).toBe(true)
    server.touch(tracker.class.Issue)
    server.touch(hr.class.PublicHoliday)
    await settle()
    expect(changes[changes.length - 1].state).toBe('ready')
  })
})

describe('a query that gets no answer', () => {
  beforeEach(() => {
    // The answers of the server come as microtasks; only the time is held.
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] })
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  function silentServer (silent: Ref<Class<Doc>>): FakeServer {
    const server = new FakeServer()
    server.projects.push(project(P1, [ANNA]), project(P2, [ANNA]))
    server.issues.push(issue('one', P1, { estimation: 5 }), issue('two', P2, { estimation: 7 }))
    server.silent.add(silent)
    return server
  }

  it.each<Ref<Class<Doc>>>([hr.class.PublicHoliday, tracker.class.Issue])('is delayed after a while and still takes a late answer (%s)', async (silent) => {
    const server = silentServer(silent)
    const store = opened(server, ANNA, [P1])
    await settle()
    jest.advanceTimersByTime(WORKLOAD_DELAY_MS - 1)
    expect(store.snapshot.state).toBe('loading')
    jest.advanceTimersByTime(1)
    expect(store.snapshot.state).toBe('delayed')

    const before = server.calls.length
    server.silent.clear()
    server.touch(silent)
    await settle()
    expect(store.snapshot.state).toBe('ready')
    expect(store.snapshot.issues.map((it) => it._id)).toEqual(['one'])
    // Only the queries that waited for this answer were asked after it.
    expect(server.calls.slice(before).every((call) => call._class === tracker.class.Issue)).toBe(true)
    expect(jest.getTimerCount()).toBe(0)
  })

  it('waits anew for another choice', async () => {
    const server = silentServer(tracker.class.Issue)
    const store = opened(server, ANNA, [P1])
    await settle()
    jest.advanceTimersByTime(WORKLOAD_DELAY_MS - 1)
    store.setProjects([P2])
    await settle()
    jest.advanceTimersByTime(WORKLOAD_DELAY_MS - 1)
    expect(store.snapshot.state).toBe('loading')
    jest.advanceTimersByTime(1)
    expect(store.snapshot.state).toBe('delayed')
  })

  it('leaves no timer behind after stop', async () => {
    const store = opened(silentServer(tracker.class.Issue), ANNA, [P1])
    await settle()
    expect(jest.getTimerCount()).toBe(1)
    store.stop()
    expect(jest.getTimerCount()).toBe(0)
  })
})

/** The departments and holidays of `calendarServer()` the way the store hands them to the resolution. */
function holidaysOf (departments: FakeDepartment[]): WorkloadHolidays {
  const loaded = {
    departments: new Map(departments.map((it) => [it._id, it])),
    holidays: calendarServer().holidays,
    head: ROOT as Ref<Department>
  }
  return loaded as unknown as WorkloadHolidays
}

describe('workload calendars', () => {
  const mask = (bits: number): WorkingDaysConfig => ({ weekdayMask: bits, holidayDepartment: TEAM as Ref<Doc> })

  it('gives a project the holidays of its department, of those above and of the root', () => {
    const [calendar] = resolveWorkloadCalendars(
      [project(P1, [ANNA], { workingDaysConfig: mask(31), hoursPerDay: 6 })],
      holidaysOf([department(ROOT), department(TEAM, ROOT)])
    ).calendars
    expect(calendar).toEqual({
      workingDaysConfig: mask(31),
      hoursPerDay: 6,
      holidays: [Date.UTC(2026, 11, 8), Date.UTC(2026, 11, 9)]
    })
  })

  it('gives a project without a department, or with an unknown one, the holidays of the root', () => {
    const holidays = holidaysOf([department(ROOT)])
    const calendars = resolveWorkloadCalendars(
      [project(P1, [ANNA]), project(P2, [ANNA], { workingDaysConfig: mask(31) })],
      holidays
    )
    expect(calendars.calendars.map((it) => it.holidays)).toEqual([[Date.UTC(2026, 11, 8)], [Date.UTC(2026, 11, 8)]])
    expect(calendars.rootHolidays).toEqual([Date.UTC(2026, 11, 8)])
  })

  it('keeps a calendar that is not set missing, also a legacy null', () => {
    const [unset, legacy] = resolveWorkloadCalendars([
      project(P1, [ANNA]),
      project(P2, [ANNA], { workingDaysConfig: null, hoursPerDay: null })
    ]).calendars
    expect(unset.workingDaysConfig).toBeUndefined()
    expect(legacy.workingDaysConfig).toBeUndefined()
    expect(legacy.hoursPerDay).toBeUndefined()
  })

  it('feeds the calculation: one project brings its calendar, several the common one', async () => {
    const server = calendarServer()
    server.projects.push(project(P1, [ANNA], { workingDaysConfig: mask(31), hoursPerDay: 6 }), project(P2, [ANNA]))
    const one = opened(server, ANNA, [P1])
    const many = opened(server, ANNA, [P1, P2])
    await settle()
    const single = resolveWorkloadCalendar(one.snapshot.calendars, one.snapshot.rootHolidays)
    expect(single).toEqual({
      weekdayMask: 31,
      hoursPerDay: 6,
      holidays: [Date.UTC(2026, 11, 8), Date.UTC(2026, 11, 9)]
    })
    const common = resolveWorkloadCalendar(many.snapshot.calendars, many.snapshot.rootHolidays)
    expect(common).toEqual({ weekdayMask: 31, hoursPerDay: 8, holidays: [Date.UTC(2026, 11, 8)] })
  })
})

describe('workload data in the calculation', () => {
  it('gives the calculation the open issues with their statuses', async () => {
    const server = calendarServer()
    server.projects.push(project(P1, [ANNA]))
    server.statuses.push(modelStatus(OPEN, task.statusCategory.Active), modelStatus(DONE, task.statusCategory.Won))
    server.issues.push(
      issue('open', P1, { status: OPEN, estimation: 8, dueDate: NOW, assignee: ANNA.person }),
      issue('done', P1, { status: DONE, estimation: 8, dueDate: NOW, assignee: BEN.person }),
      // No status of this id was returned: the issue stays, and stays open.
      issue('unknown', P1, { status: 'elsewhere' as Ref<IssueStatus>, estimation: 4, dueDate: NOW })
    )
    const store = opened(server, ANNA, [P1])
    await settle()
    expect(server.asked(ANNA, tracker.class.Issue)).toEqual([{ space: { $in: [P1] }, status: { $nin: [DONE] } }])
    expect(store.snapshot.issues.map((it) => it._id)).toEqual(['open', 'unknown'])
    expect(store.snapshot.statuses.get(DONE)).toEqual({ category: task.statusCategory.Won })
    const result = calculateWorkload(
      store.snapshot.issues,
      resolveWorkloadCalendar(store.snapshot.calendars, store.snapshot.rootHolidays),
      { now: NOW, statuses: store.snapshot.statuses }
    )
    expect(result.rows.map((it) => [it.assignee, it.cells[result.currentWeek].plannedHours])).toEqual([
      [ANNA.person, 8]
    ])
    expect(result.weeks[result.currentWeek].capacityHours).toBe(40)
  })
})

/**
 * The statuses the tracker model creates (`models/tracker/src/index.ts`, `classicIssueTaskStatuses`): five, in the
 * model space. Done closes an issue as won, Canceled as lost.
 */
function classicStatuses (): FakeStatus[] {
  return [
    modelStatus('backlog', task.statusCategory.UnStarted),
    modelStatus(OPEN, task.statusCategory.ToDo),
    modelStatus('in-progress', task.statusCategory.Active),
    modelStatus(DONE, task.statusCategory.Won),
    modelStatus(CANCELED, task.statusCategory.Lost)
  ]
}

/** Planned hours of the week of `NOW`: of every person, added up. */
function weekHours (data: WorkloadData): number {
  const result = calculateWorkload(data.issues, resolveWorkloadCalendar(data.calendars, data.rootHolidays), {
    now: NOW,
    statuses: data.statuses
  })
  return result.rows.reduce((sum, row) => sum + row.cells[result.currentWeek].plannedHours, 0)
}

describe('statuses in the model', () => {
  it('leaves a closed and a canceled issue out, although their statuses lie in no project', async () => {
    const server = new FakeServer()
    server.projects.push(project(P1, [ANNA]))
    server.statuses.push(...classicStatuses())
    server.issues.push(
      issue('open', P1, { status: OPEN, estimation: 8, dueDate: NOW, assignee: ANNA.person }),
      issue('done', P1, { status: DONE, estimation: 8, dueDate: NOW, assignee: BEN.person }),
      issue('canceled', P1, { status: CANCELED, estimation: 8, dueDate: NOW })
    )
    const store = opened(server, ANNA, [P1])
    await settle()
    expect(server.asked(ANNA, tracker.class.Issue)).toEqual([
      { space: { $in: [P1] }, status: { $nin: [DONE, CANCELED] } }
    ])
    expect(store.snapshot.issues.map((it) => it._id)).toEqual(['open'])
    expect(store.snapshot.statuses.get(DONE)).toEqual({ category: task.statusCategory.Won })
    expect(weekHours(store.snapshot)).toBe(8)
  })

  it.each([
    { closing: 'closing', status: DONE },
    { closing: 'canceling', status: CANCELED }
  ])('$closing an issue of this week takes its hours out of the week sum, choice unchanged', async ({ status }) => {
    const server = new FakeServer()
    server.projects.push(project(P1, [ANNA]))
    server.statuses.push(...classicStatuses())
    const work = issue('one', P1, { status: OPEN, estimation: 8, dueDate: NOW, assignee: ANNA.person })
    server.issues.push(work)
    const store = opened(server, ANNA, [P1])
    await settle()
    expect(weekHours(store.snapshot)).toBe(8)
    // Eight hours estimated and none reported. The issue changes where it lies; the choice does not.
    work.status = status
    server.touch(tracker.class.Issue)
    await settle()
    expect(store.snapshot.issues).toEqual([])
    expect(weekHours(store.snapshot)).toBe(0)
  })

  it('uses the shared statuses without a query; a new choice asks for the issues only', async () => {
    const server = new FakeServer()
    server.projects.push(project(P1, [ANNA]), project(P2, [ANNA]))
    server.statuses.push(...classicStatuses())
    const store = opened(server, ANNA, [P1])
    await settle()
    store.setProjects([P2])
    await settle()
    expect(server.asked(ANNA, tracker.class.IssueStatus)).toEqual([])
    expect(server.asked(ANNA, tracker.class.Issue)).toEqual([
      { space: { $in: [P1] }, status: { $nin: [DONE, CANCELED] } },
      { space: { $in: [P2] }, status: { $nin: [DONE, CANCELED] } }
    ])
    expect(store.snapshot.state).toBe('ready')
  })

  it('asks for the issues again when a status changes', async () => {
    const server = new FakeServer()
    server.projects.push(project(P1, [ANNA]))
    const review = modelStatus('review', task.statusCategory.Active)
    server.statuses.push(
      modelStatus(OPEN, task.statusCategory.Active),
      review,
      modelStatus(DONE, task.statusCategory.Won)
    )
    server.issues.push(
      issue('open', P1, { estimation: 5 }),
      issue('reviewed', P1, { status: review._id, estimation: 7 })
    )
    const store = opened(server, ANNA, [P1])
    await settle()
    expect(store.snapshot.issues.map((it) => it._id)).toEqual(['open', 'reviewed'])
    // The status becomes one that closes, as when a task type is changed.
    review.category = task.statusCategory.Won
    store.setStatuses(server.statuses)
    await settle()
    expect(server.asked(ANNA, tracker.class.Issue)).toEqual([
      { space: { $in: [P1] }, status: { $nin: [DONE] } },
      { space: { $in: [P1] }, status: { $nin: ['review', DONE] } }
    ])
    expect(store.snapshot.issues.map((it) => it._id)).toEqual(['open'])
  })

  it('asks for a new choice after stop without another status query', async () => {
    const server = new FakeServer()
    server.projects.push(project(P1, [ANNA]), project(P2, [ANNA]))
    server.statuses.push(...classicStatuses())
    const store = opened(server, ANNA, [P1])
    await settle()
    store.stop()
    store.setProjects([P2])
    expect(store.snapshot.state).toBe('loading')
    await settle()
    expect(server.asked(ANNA, tracker.class.IssueStatus)).toHaveLength(0)
    expect(store.snapshot.state).toBe('ready')
    expect(store.snapshot.projects.map((it) => it._id)).toEqual([P2])
  })
})
