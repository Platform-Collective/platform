// SPDX-License-Identifier: EPL-2.0

import type { Person } from '@hcengineering/contact'
import core, {
  type AccountUuid,
  type Class,
  type Doc,
  type DocumentQuery,
  type FindOptions,
  type FindResult,
  type Ref,
  type Space
} from '@hcengineering/core'
import hr, { type Department, type PublicHoliday } from '@hcengineering/hr'
import tracker, { type IssueStatus, type Project, type WorkingDaysConfig } from '@hcengineering/tracker'
import type { WorkloadIssue } from '../workload/calc'
import type { WorkloadQuery } from '../workload/data'

export type FakeProject = Pick<Project, '_id' | '_class' | 'space' | 'name' | 'members' | 'archived'> & {
  workingDaysConfig?: WorkingDaysConfig | null
  hoursPerDay?: number | null
}

export type FakeStatus = Pick<IssueStatus, '_id' | '_class' | 'space' | 'category'>

/** A status the way the tracker model creates it: in the model space, not in a project. */
export function modelStatus (_id: string, category: IssueStatus['category']): FakeStatus {
  return { _id: _id as Ref<IssueStatus>, _class: tracker.class.IssueStatus, space: core.space.Model, category }
}

/** An issue with the fields the workload reads. */
export type FakeIssue = WorkloadIssue & { _class: Ref<Class<Doc>>, space: Ref<Project> }

export type FakeDepartment = Pick<Department, '_id' | 'parent'> & { _class: Ref<Class<Doc>> }

export type FakeHoliday = Pick<PublicHoliday, '_id' | 'date' | 'department'> & { _class: Ref<Class<Doc>> }

export interface FakeAccount {
  uuid: AccountUuid
  person: Ref<Person>
}

export interface Call {
  account: AccountUuid
  _class: Ref<Class<Doc>>
  query: DocumentQuery<Doc>
  options?: FindOptions<Doc>
}

export interface Subscription {
  account: FakeAccount
  _class: Ref<Class<Doc>>
  query: DocumentQuery<Doc>
  options?: FindOptions<Doc>
  callback: (result: FindResult<Doc>) => Promise<void> | void
  active: boolean
}

interface Condition {
  $in?: unknown[]
  $nin?: unknown[]
}

function matches (query: DocumentQuery<Doc>, doc: Doc): boolean {
  for (const [field, condition] of Object.entries(query)) {
    const value: unknown = Reflect.get(doc, field)
    const { $in, $nin } = (condition ?? {}) as Condition
    if ($in !== undefined && !$in.some((id) => id === value)) return false
    if ($nin !== undefined && $nin.some((id) => id === value)) return false
    if ($in === undefined && $nin === undefined && value !== condition) return false
  }
  return true
}

/**
 * Server for the workload tests: answers the queries of a client with the documents the account may read.
 *
 * A project and its issues are readable for the members of the project. Every account may read the statuses, which
 * lie in the model, and the departments and public holidays. This stands in for the server and is not its security.
 */
export class FakeServer {
  /** Every query every client asked, in order. */
  readonly calls: Call[] = []
  /** Every subscription ever made, also the ended ones. */
  readonly subscriptions: Subscription[] = []
  /** Classes whose queries get no answer, like a Live Query whose read failed. */
  readonly silent = new Set<Ref<Class<Doc>>>()
  projects: FakeProject[] = []
  statuses: FakeStatus[] = []
  issues: FakeIssue[] = []
  departments: FakeDepartment[] = []
  holidays: FakeHoliday[] = []

  isMember (account: FakeAccount, space: Ref<Space>): boolean {
    return this.projects.find((project) => project._id === space)?.members.includes(account.uuid) ?? false
  }

  mayRead (account: FakeAccount, doc: Doc): boolean {
    if (doc._class === tracker.class.Project) return this.isMember(account, doc._id as Ref<Space>)
    if (doc._class === tracker.class.Issue) return this.isMember(account, doc.space)
    return true
  }

  private docsOf (_class: Ref<Class<Doc>>): Doc[] {
    if (_class === tracker.class.Project) return this.projects as unknown as Doc[]
    if (_class === tracker.class.IssueStatus) return this.statuses as unknown as Doc[]
    if (_class === tracker.class.Issue) return this.issues as unknown as Doc[]
    if (_class === hr.class.Department) return this.departments as unknown as Doc[]
    if (_class === hr.class.PublicHoliday) return this.holidays as unknown as Doc[]
    return []
  }

  /** The documents of a subscription's class its account may read and that match its query. */
  answer (subscription: Subscription): FindResult<Doc> {
    const docs = this.docsOf(subscription._class).filter(
      (doc) => this.mayRead(subscription.account, doc) && matches(subscription.query, doc)
    )
    const projection = subscription.options?.projection
    if (projection === undefined) return docs as FindResult<Doc>
    return docs.map((doc) => {
      const projected = Object.fromEntries(
        Object.entries(projection)
          .filter(([, included]) => included === 1)
          .map(([field]) => [field, Reflect.get(doc, field)])
      )
      return projected as unknown as Doc
    }) as FindResult<Doc>
  }

  private deliver (subscription: Subscription): void {
    queueMicrotask(() => {
      if (!subscription.active || this.silent.has(subscription._class)) return
      void subscription.callback(this.answer(subscription))
    })
  }

  /** Answers again every active query of a class, after the tests changed documents. */
  touch (_class: Ref<Class<Doc>>): void {
    for (const subscription of this.subscriptions) {
      if (subscription.active && subscription._class === _class) this.deliver(subscription)
    }
  }

  /** The queries an account's client asked, with the class `query` was called with. */
  asked (account: FakeAccount, _class: Ref<Class<Doc>>): Array<DocumentQuery<Doc>> {
    return this.calls
      .filter((call) => call.account === account.uuid && call._class === _class)
      .map((call) => call.query)
  }

  /** A client that asks this server, with the interface the store uses. */
  client (account: FakeAccount): WorkloadQuery {
    const mine: Subscription[] = []
    const query: WorkloadQuery['query'] = (_class, query, callback, options) => {
      const subscription: Subscription = {
        account,
        _class,
        query,
        options,
        callback: callback as (result: FindResult<Doc>) => Promise<void> | void,
        active: true
      }
      mine.push(subscription)
      this.subscriptions.push(subscription)
      this.calls.push({
        account: account.uuid,
        _class: subscription._class,
        query: subscription.query,
        options
      })
      this.deliver(subscription)
      return true
    }
    return {
      query,
      unsubscribe: (): void => {
        for (const subscription of mine) subscription.active = false
        mine.length = 0
      }
    }
  }
}

/** Lets the server answer everything that was asked. */
export async function settle (): Promise<void> {
  for (let round = 0; round < 8; round++) await Promise.resolve()
}
