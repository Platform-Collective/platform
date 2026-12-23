// SPDX-License-Identifier: EPL-2.0

import type { Department, PublicHoliday } from '@hcengineering/hr'
import hr from '@hcengineering/hr'
import {
  type Class,
  type Doc,
  type DocumentQuery,
  type FindOptions,
  type FindResult,
  type Ref,
  type Status
} from '@hcengineering/core'
import task from '@hcengineering/task'
import tracker, { type Issue, type IssueStatus, type Project } from '@hcengineering/tracker'
import type { WorkloadProjectCalendar } from './calc'
import { resolveWorkloadCalendars } from './calendar'

/** The part of a Live Query (`createQuery()` of the presentation package) the store uses. */
export interface WorkloadQuery {
  query: <T extends Doc>(
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    callback: (result: FindResult<T>) => void | Promise<void>,
    options?: FindOptions<T>
  ) => boolean
  unsubscribe: () => void
}

/**
 * What the store has loaded: the chosen projects with their open issues and calendars, and the statuses. Nothing of
 * it is stored at the server.
 */
export interface WorkloadData {
  /**
   * `ready` when every query has answered, `loading` until then, and `delayed` when that takes long. A Live Query does
   * not say that its read failed, so a failed read shows as `delayed` too.
   */
  state: 'loading' | 'delayed' | 'ready'
  /** The chosen projects the account may read, in the order they were chosen. */
  projects: readonly Project[]
  /** Issues of these projects whose status does not close them, as the query delivered them. */
  issues: readonly Issue[]
  /** The statuses the account may read, by id. They lie in the model and not in a project. */
  statuses: ReadonlyMap<Ref<IssueStatus>, Pick<Status, 'category'>>
  /** Calendar of each of the projects, and the holidays of the root department; see `resolveWorkloadCalendar`. */
  calendars: readonly WorkloadProjectCalendar[]
  rootHolidays: readonly number[]
}

type Slot = 'projects' | 'statuses' | 'issues' | 'departments' | 'holidays'

const ALL_SLOTS: readonly Slot[] = ['projects', 'statuses', 'issues', 'departments', 'holidays']

/** Query for the chosen projects. The server leaves out the ones the account may not read. */
export function workloadProjectsQuery (projects: ReadonlyArray<Ref<Project>>): DocumentQuery<Project> {
  return { _id: { $in: [...projects] } }
}

/**
 * Query for the issue statuses. It names no project: the tracker keeps the statuses in the model, not in the
 * projects (`models/tracker/src/index.ts`, `classicIssueTaskStatuses`). The server leaves out those the account
 * may not read, as with every query.
 */
export function workloadStatusesQuery (): DocumentQuery<IssueStatus> {
  return {}
}

/** Query for the issues of the projects in `scope` that are not closed by one of `closed`. */
export function workloadIssuesQuery (
  scope: ReadonlyArray<Ref<Project>>,
  closed: ReadonlyArray<Ref<IssueStatus>>
): DocumentQuery<Issue> {
  const query: DocumentQuery<Issue> = { space: { $in: [...scope] } }
  if (closed.length > 0) query.status = { $nin: [...closed] }
  return query
}

const WORKLOAD_ISSUE_PROJECTION: FindOptions<Issue>['projection'] = {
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

/**
 * Ids of the statuses that close an issue. The rule is the one of `calculateWorkload`: the category is "won" or
 * "lost". An issue with any other status is asked for; an issue with a status that is not known stays open there.
 */
export function closedStatuses (
  statuses: ReadonlyArray<Pick<IssueStatus, '_id' | 'category'>>
): Array<Ref<IssueStatus>> {
  return statuses
    .filter((status) => status.category === task.statusCategory.Won || status.category === task.statusCategory.Lost)
    .map((status) => status._id)
}

/** How long the queries may take before the data counts as delayed. */
export const WORKLOAD_DELAY_MS = 15_000

function sameIds (a: ReadonlyArray<Ref<Project>>, b: ReadonlyArray<Ref<Project>>): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index])
}

function record<T> (value: T): Record<Slot, T> {
  return { projects: value, statuses: value, issues: value, departments: value, holidays: value }
}

/**
 * Loads what the workload needs for the chosen projects with a fixed number of Live Queries, however many issues
 * there are:
 *
 * 1. The projects. The answer is the scope: only in the projects the server returned are issues asked for. A
 *    chosen project the account may not read is left out by the server and stays out of every result.
 * 2. The statuses, once and for no project in particular, then the issues of the scope that are not closed. The
 *    query for the issues keeps the filter to the scope and leaves out the statuses of the categories "won" and
 *    "lost".
 * 3. The public holidays, independent of the projects.
 *
 * The queries for the statuses and the holidays stay until {@link WorkloadDataStore.stop}, also over an empty choice.
 *
 * Everything comes from the ordinary read path, so the account gets nothing it may not read. A sum over the issues
 * here is a sum over issues the account may read; it does not tell how much work is hidden from the account.
 *
 * Framework-free: the queries are passed in, the result is read from `snapshot` or received in `onChange`.
 */
export class WorkloadDataStore {
  /** The chosen projects. */
  private wanted: Array<Ref<Project>> = []
  /** Ids of the chosen projects the server returned. */
  private scope: Array<Ref<Project>> = []
  /** Whether the query for the statuses runs. It is asked once: the statuses do not depend on the choice. */
  private statusesAsked = false
  private projects: Project[] = []
  private statuses: IssueStatus[] = []
  private issues: Issue[] = []
  private departments = new Map<Ref<Department>, Department>()
  private holidays: PublicHoliday[] = []
  /** Whether a query has a result. A query asked again has none until it answers. */
  private answered = record(true)
  /** Runs while queries are waited for. */
  private timer: ReturnType<typeof setTimeout> | undefined
  private delayed = false
  /** Changes when a slot is asked again or silenced; a callback of an earlier subscription is ignored. */
  private readonly token = record(0)
  private data: WorkloadData

  constructor (
    private readonly q: Record<Slot, WorkloadQuery>,
    private readonly hrModelPresent: boolean,
    private readonly onChange: (data: WorkloadData) => void = () => {}
  ) {
    if (hrModelPresent) {
      this.answered.departments = false
      this.answered.holidays = false
    }
    this.data = this.compute()
  }

  get snapshot (): WorkloadData {
    return this.data
  }

  /** Asks for the public holidays. Call it once, before or after {@link WorkloadDataStore.setProjects}. */
  start (): void {
    if (!this.hrModelPresent) return
    this.listen('departments', hr.class.Department, {}, (res) => {
      this.departments = new Map(res.map((department) => [department._id, department]))
    })
    this.listen('holidays', hr.class.PublicHoliday, {}, (res) => {
      this.holidays = res
    })
    this.publish()
  }

  /** Ends every query. */
  stop (): void {
    for (const slot of ALL_SLOTS) this.silence(slot)
    this.statusesAsked = false
    this.endWait()
  }

  /** Chooses the projects. An empty choice loads nothing. */
  setProjects (projects: ReadonlyArray<Ref<Project>>): void {
    const wanted: Array<Ref<Project>> = [...new Set(projects)]
    if (sameIds(wanted, this.wanted)) return
    this.wanted = wanted
    // Nothing of the earlier choice stays: a snapshot never mixes two choices, not even while loading.
    this.silence('issues')
    this.issues = []
    this.projects = []
    this.scope = []
    this.endWait()
    if (wanted.length === 0) {
      this.silence('projects')
    } else {
      this.listen('projects', tracker.class.Project, workloadProjectsQuery(wanted), (res) => {
        const byId = new Map(res.map((project) => [project._id, project]))
        this.projects = wanted.flatMap((id) => byId.get(id) ?? [])
        this.syncScope()
      })
      this.listenStatuses()
    }
    this.publish()
  }

  /** Asks for the issues of the scope, when the scope has changed. */
  private syncScope (): void {
    const scope = this.projects.map((project) => project._id)
    if (sameIds(scope, this.scope)) return
    this.scope = scope
    this.listenIssues()
  }

  /** Asks for the statuses once. A new choice leaves the query running, so the choice does not wait for them. */
  private listenStatuses (): void {
    if (this.statusesAsked) return
    this.statusesAsked = true
    this.listen('statuses', tracker.class.IssueStatus, workloadStatusesQuery(), (res) => {
      this.statuses = res
      this.listenIssues()
    })
  }

  /** Asks for the issues of the scope that are not closed. They wait for the scope and for the statuses. */
  private listenIssues (): void {
    // The issues of the earlier scope or statuses do not stay, not until the new query has answered.
    this.silence('issues')
    this.issues = []
    if (this.scope.length === 0 || !this.answered.statuses) return
    this.listen(
      'issues',
      tracker.class.Issue,
      workloadIssuesQuery(this.scope, closedStatuses(this.statuses)),
      (res) => {
        this.issues = res
      },
      { projection: WORKLOAD_ISSUE_PROJECTION }
    )
  }

  private listen<T extends Doc> (
    slot: Slot,
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    receive: (result: FindResult<T>) => void,
    options?: FindOptions<T>
  ): void {
    const target = this.q[slot]
    target.unsubscribe()
    const token = ++this.token[slot]
    this.answered[slot] = false
    target.query(
      _class,
      query,
      (result) => {
        if (token !== this.token[slot]) return
        this.answered[slot] = true
        receive(result)
        this.publish()
      },
      options
    )
  }

  /** Ends the query of a slot; nothing of it is pending after that. */
  private silence (slot: Slot): void {
    this.q[slot].unsubscribe()
    this.token[slot]++
    this.answered[slot] = true
  }

  private isAnswered (): boolean {
    return ALL_SLOTS.every((slot) => this.answered[slot])
  }

  private endWait (): void {
    clearTimeout(this.timer)
    this.timer = undefined
    this.delayed = false
  }

  /** Watches the time while a query is waited for. A late answer still counts. */
  private watchWait (): void {
    if (this.isAnswered()) {
      this.endWait()
    } else if (!this.delayed && this.timer === undefined) {
      this.timer = setTimeout(() => {
        this.timer = undefined
        this.delayed = true
        this.publish()
      }, WORKLOAD_DELAY_MS)
    }
  }

  private compute (): WorkloadData {
    const holidays = this.hrModelPresent
      ? { departments: this.departments, holidays: this.holidays, head: hr.ids.Head }
      : undefined
    const { calendars, rootHolidays } = resolveWorkloadCalendars(this.projects, holidays)
    return {
      state: this.isAnswered() ? 'ready' : this.delayed ? 'delayed' : 'loading',
      projects: this.projects,
      issues: this.issues,
      statuses: new Map(this.statuses.map((status) => [status._id, { category: status.category }])),
      calendars,
      rootHolidays
    }
  }

  private publish (): void {
    this.watchWait()
    this.data = this.compute()
    this.onChange(this.data)
  }
}
