// SPDX-License-Identifier: EPL-2.0

import core, {
  AccountRole,
  type AccountUuid,
  type Class,
  type Data,
  type Doc,
  type DocumentQuery,
  type DocumentUpdate,
  type FindResult,
  Hierarchy,
  type MeasureContext,
  MeasureMetricsContext,
  ModelDb,
  type PersonId,
  type Ref,
  type SessionData,
  toFindResult,
  type Tx,
  TxFactory,
  type TxCreateDoc,
  type TxUpdateDoc,
  type WorkspaceUuid
} from '@hcengineering/core'
import { BaseMiddleware, isAfterCursor, type PipelineContext, type ServerFindOptions } from '@hcengineering/server-core'
import tracker, {
  type Issue,
  type IssueFieldHistoryResult,
  IssuePriority,
  issueFieldHistoryDomain,
  type Project
} from '@hcengineering/tracker'
import { extractIssueFieldEvents, IssueFieldHistoryMiddleware } from '../issue-field-history'

const ISSUE = 'issue-1' as Ref<Issue>
const OTHER_ISSUE = 'issue-2' as Ref<Issue>
const PROJECT_A = 'project-a' as Ref<Project>
const PROJECT_B = 'project-b' as Ref<Project>
const AUTHOR = 'author-social' as PersonId
const ACCOUNT = 'account-1' as AccountUuid
const factory = new TxFactory(AUTHOR)

function update (
  id: string,
  operations: DocumentUpdate<Issue>,
  modifiedOn = 100,
  objectSpace: Ref<Project> = PROJECT_A
): TxUpdateDoc<Issue> {
  const tx = factory.createTxUpdateDoc(tracker.class.Issue, objectSpace, ISSUE, operations, false, modifiedOn)
  tx._id = id as Ref<TxUpdateDoc<Issue>>
  return tx
}

function creates (count: number, objectSpace: Ref<Project> = PROJECT_A): Array<TxCreateDoc<Issue>> {
  return Array.from({ length: count }, (_, index) =>
    factory.createTxCreateDoc(
      tracker.class.Issue,
      objectSpace,
      { title: 'Issue' } as unknown as Data<Issue>,
      ISSUE,
      index
    )
  )
}

class HistoryStorage extends BaseMiddleware {
  readonly txes: Tx[] = []
  issueId = ISSUE
  issueSpace = PROJECT_A
  issueSequence: Array<Ref<Project>> = []
  readable = true
  readonly pageLimits: Array<number | undefined> = []

  static create (context: PipelineContext): HistoryStorage {
    return new HistoryStorage(context)
  }

  override async findAll<T extends Doc> (
    _ctx: Parameters<BaseMiddleware['findAll']>[0],
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: ServerFindOptions<T>
  ): Promise<FindResult<T>> {
    if (_class === tracker.class.Issue) {
      if (this.issueSequence.length > 0) this.issueSpace = this.issueSequence.shift() as Ref<Project>
      const visible = this.readable && query._id === this.issueId
      return toFindResult(
        (visible
          ? [{ _id: this.issueId, _class: tracker.class.Issue, space: this.issueSpace, createdOn: 1 }]
          : []) as unknown as T[]
      )
    }
    if (_class === tracker.class.Project) {
      const visible = this.readable && [PROJECT_A, PROJECT_B].includes(query._id as Ref<Project>)
      return toFindResult((visible ? [{ _id: query._id, _class: tracker.class.Project }] : []) as unknown as T[])
    }
    expect(query).toEqual({ objectId: this.issueId, objectClass: tracker.class.Issue, objectSpace: this.issueSpace })
    if (options?.projection === undefined) this.pageLimits.push(options?.limit)
    let result = this.txes.filter((raw) => {
      const tx = raw as TxUpdateDoc<Issue>
      return (
        tx.objectId === query.objectId && tx.objectClass === query.objectClass && tx.objectSpace === query.objectSpace
      )
    })
    const pagination = options?.pagination
    if (pagination !== undefined) {
      result.sort((left, right) =>
        options?.sort?.modifiedOn === undefined
          ? left._id.localeCompare(right._id)
          : right.modifiedOn - left.modifiedOn || right._id.localeCompare(left._id)
      )
      result = result.filter((tx) => isAfterCursor(tx, pagination))
    }
    return toFindResult(result.slice(0, options?.limit) as unknown as T[])
  }
}

async function setup (): Promise<{
  storage: HistoryStorage
  read: (params: Record<string, unknown>) => Promise<IssueFieldHistoryResult>
}> {
  const hierarchy = new Hierarchy()
  const context: PipelineContext = {
    hierarchy,
    modelDb: new ModelDb(hierarchy),
    workspace: { uuid: 'workspace' as WorkspaceUuid, url: 'workspace' },
    branding: null,
    contextVars: {}
  }
  const storage = HistoryStorage.create(context)
  const middleware = await IssueFieldHistoryMiddleware.create(new MeasureMetricsContext('test', {}), context, storage)
  const ctx = new MeasureMetricsContext('test', {}) as MeasureContext<SessionData>
  ctx.contextData = {
    account: { uuid: ACCOUNT, role: AccountRole.User, primarySocialId: AUTHOR, socialIds: [AUTHOR], fullSocialIds: [] },
    broadcast: { txes: [], targets: {}, queue: [], sessions: {} },
    contextCache: new Map(),
    removedMap: new Map(),
    service: 'test',
    sessionId: 'test-session',
    workspace: context.workspace,
    socialStringsToUsers: new Map()
  }
  return {
    storage,
    read: async (params) =>
      (await middleware.domainRequest(ctx, issueFieldHistoryDomain, params)).value as IssueFieldHistoryResult
  }
}

describe('issue field extraction', () => {
  it('maps direct, $set, $unset and $inc without inventing values', () => {
    const tx = update('tx-fields', {
      priority: IssuePriority.High,
      $set: { startDate: 123 },
      $unset: { dueDate: true },
      $inc: { estimation: 2.5 }
    } as unknown as DocumentUpdate<Issue>)
    expect(extractIssueFieldEvents(tx)).toEqual([
      { tx: 'tx-fields', modifiedOn: 100, modifiedBy: AUTHOR, field: 'priority', current: IssuePriority.High },
      { tx: 'tx-fields', modifiedOn: 100, modifiedBy: AUTHOR, field: 'startDate', current: 123 },
      { tx: 'tx-fields', modifiedOn: 100, modifiedBy: AUTHOR, field: 'dueDate', current: null },
      { tx: 'tx-fields', modifiedOn: 100, modifiedBy: AUTHOR, field: 'estimation', delta: 2.5 }
    ])
    expect(extractIssueFieldEvents(tx).every((event) => !('previous' in event))).toBe(true)
  })

  it('preserves ambiguous or invalid target operations as unknown and ignores irrelevant updates', () => {
    const tx = update('tx-unknown', {
      priority: IssuePriority.Low,
      estimation: 'bad',
      $inc: { priority: 1 },
      $push: { startDate: 1, title: 'not-a-field' },
      title: 'irrelevant'
    } as unknown as DocumentUpdate<Issue>)
    expect(extractIssueFieldEvents(tx)).toEqual([
      { tx: 'tx-unknown', modifiedOn: 100, modifiedBy: AUTHOR, field: 'priority', unknown: true },
      { tx: 'tx-unknown', modifiedOn: 100, modifiedBy: AUTHOR, field: 'startDate', unknown: true },
      { tx: 'tx-unknown', modifiedOn: 100, modifiedBy: AUTHOR, field: 'estimation', unknown: true }
    ])
    expect(extractIssueFieldEvents(creates(1)[0])).toEqual([])
  })
})

describe('issue field history domain read', () => {
  it('paginates 100 and 101 relevant transactions with an _id tiebreak and bounded reads', async () => {
    const { storage, read } = await setup()
    for (let index = 0; index < 100; index++) {
      storage.txes.push(update(`tx-${index.toString().padStart(3, '0')}`, { priority: IssuePriority.High }))
    }
    const exact = await read({ issueId: ISSUE, limit: 100 })
    expect(exact.events).toHaveLength(100)
    expect(exact.nextCursor).toBeUndefined()

    storage.txes.push(update('tx-100', { priority: IssuePriority.Low }))
    const first = await read({ issueId: ISSUE, limit: 100 })
    expect(first.events).toHaveLength(100)
    expect(first.events[0]).toMatchObject({ tx: 'tx-100', current: IssuePriority.Low })
    expect(first.events.at(-1)).toMatchObject({ tx: 'tx-001' })
    const second = await read({ issueId: ISSUE, limit: 100, cursor: first.nextCursor })
    expect(second.events.map((event) => event.tx)).toEqual(['tx-000'])
    expect(second.nextCursor).toBeUndefined()
    expect(new Set([...first.events, ...second.events].map((event) => event.tx)).size).toBe(101)
    expect(storage.pageLimits).toEqual([101, 101, 101])
  })

  it('validates limits and cursors and keeps empty filtered pages bounded', async () => {
    const { storage, read } = await setup()
    storage.txes.push(update('irrelevant-1', { title: 'one' }), update('irrelevant-2', { title: 'two' }))
    const first = await read({ issueId: ISSUE, limit: 1 })
    expect(first).toMatchObject({ events: [] })
    expect(first.nextCursor).toBeDefined()
    const second = await read({ issueId: ISSUE, limit: 1, cursor: first.nextCursor })
    expect(second).toEqual({ events: [] })
    expect(storage.pageLimits).toEqual([2, 2])
    await expect(read({ issueId: ISSUE, limit: 101 })).rejects.toThrow()
    await expect(read({ issueId: ISSUE, cursor: 'not-a-cursor' })).rejects.toThrow()
    storage.issueId = OTHER_ISSUE
    await expect(read({ issueId: OTHER_ISSUE, cursor: first.nextCursor })).rejects.toThrow()
    storage.issueId = ISSUE
    await read({ issueId: ISSUE })
    expect(storage.pageLimits.at(-1)).toBe(101)
  })

  it('uses only the current project and rejects ambiguous or moved histories', async () => {
    const { storage, read } = await setup()
    storage.txes.push(
      update('a-old', { priority: IssuePriority.High }, 100, PROJECT_A),
      update('b-move', { priority: IssuePriority.Low }, 101, PROJECT_B),
      update('a-new', { dueDate: 200 }, 102, PROJECT_A)
    )
    expect((await read({ issueId: ISSUE })).events.map((event) => event.tx)).toEqual(['a-new', 'a-old'])

    storage.issueSequence = [PROJECT_A, PROJECT_B]
    expect(await read({ issueId: ISSUE })).toEqual({ events: [], unsupported: 'changed' })
    storage.issueSpace = PROJECT_B
    storage.txes.push(...creates(2, PROJECT_B))
    expect(await read({ issueId: ISSUE })).toEqual({ events: [], unsupported: 'unavailable' })
    storage.txes.pop()
    storage.txes.push(factory.createTxRemoveDoc(tracker.class.Issue, PROJECT_B, ISSUE))
    expect(await read({ issueId: ISSUE })).toEqual({ events: [], unsupported: 'unavailable' })
    storage.readable = false
    expect(await read({ issueId: ISSUE })).toEqual({ events: [], unsupported: 'unavailable' })
  })

  it('detects an operator move-out beyond the first batch of markers', async () => {
    const { storage, read } = await setup()
    for (let index = 0; index < 101; index++) {
      storage.txes.push(update(`tx-${index.toString().padStart(3, '0')}`, { estimation: index }))
    }
    storage.txes.push(update('tx-z', { $set: { space: PROJECT_A } } as unknown as DocumentUpdate<Issue>))
    const first = await read({ issueId: ISSUE, limit: 1 })
    expect(first.nextCursor).toBeDefined()
    storage.txes.push(update('tx-zz', { $set: { space: PROJECT_B } } as unknown as DocumentUpdate<Issue>))
    expect(await read({ issueId: ISSUE, limit: 1 })).toEqual({ events: [], unsupported: 'unavailable' })
  })
})
