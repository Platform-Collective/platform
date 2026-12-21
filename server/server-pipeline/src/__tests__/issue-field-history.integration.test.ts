// SPDX-License-Identifier: EPL-2.0

import activity, { type DocUpdateMessage } from '@hcengineering/activity'
import buildModel from '@hcengineering/model-all'
import core, {
  type Account,
  AccountRole,
  type AccountUuid,
  type Class,
  type Data,
  type Doc,
  type Domain,
  DOMAIN_TX,
  type DocumentQuery,
  type FindOptions,
  type FindResult,
  type Hierarchy,
  ModelDb,
  type MeasureContext,
  MeasureMetricsContext,
  type PersonId,
  type Ref,
  type SessionData,
  SocialIdType,
  systemAccount,
  type Tx,
  TxFactory,
  type TxCreateDoc,
  type TxResult,
  type TxUpdateDoc,
  type WorkspaceIds,
  type WorkspaceUuid
} from '@hcengineering/core'
import { createMongoAdapter, createMongoTxAdapter, getMongoClient, shutdownMongo } from '@hcengineering/mongo'
import { addLocation, type Plugin } from '@hcengineering/platform'
import { createPostgresAdapter, createPostgresTxAdapter, getDBClient, shutdownPostgres } from '@hcengineering/postgres'
import serverCore, {
  type BroadcastOps,
  createDummyStorageAdapter,
  type DbAdapterFactory,
  DummyDbAdapter,
  paginateInMemoryAsync,
  type Pipeline,
  type ServerFindOptions,
  type Trigger,
  type TriggerControl
} from '@hcengineering/server-core'
import tracker, {
  type Issue,
  type IssueFieldHistoryResult,
  IssuePriority,
  issueFieldHistoryDomain,
  type Project
} from '@hcengineering/tracker'
import { randomUUID } from 'crypto'
import { createServerPipeline, registerAdapterFactory, registerTxAdapterFactory } from '../pipeline'
import { registerServerPlugins } from '../serverPlugins'
import { registerStringLoaders } from '../internationalization'

type Backend = 'postgres' | 'cockroach' | 'mongo' | 'memory'

const backend = (process.env.ISSUE_HISTORY_BACKEND ?? 'memory') as Backend
const url =
  backend === 'postgres'
    ? process.env.POSTGRES_URL
    : backend === 'cockroach'
      ? process.env.DB_URL
      : process.env.MONGO_URL
const PROJECT_A = 'project-a' as Ref<Project>
const PROJECT_B = 'project-b' as Ref<Project>
const PROJECT_C = 'project-c' as Ref<Project>
const PROJECT_D = 'project-d' as Ref<Project>
const ISSUE = 'issue-1' as Ref<Issue>
const WARMUP_ISSUE = 'issue-warmup' as Ref<Issue>
const MEMBER = 'member-account' as AccountUuid
const MEMBER_SOCIAL = 'member-social' as PersonId
const BOTH = 'both-projects-account' as AccountUuid
const BOTH_SOCIAL = 'both-projects-social' as PersonId
const OUTSIDER = 'outsider-account' as AccountUuid
const OUTSIDER_SOCIAL = 'outsider-social' as PersonId
const TEST_PLUGIN = 'test-issue-history' as Plugin

function account (uuid: AccountUuid, socialId: PersonId): Account {
  return {
    uuid,
    role: AccountRole.User,
    primarySocialId: socialId,
    socialIds: [socialId],
    fullSocialIds: [
      {
        _id: socialId,
        type: SocialIdType.EMAIL,
        value: `${socialId}@example.test`,
        key: `email:${socialId}@example.test`
      }
    ]
  }
}

function session (account: Account, workspace: WorkspaceIds): MeasureContext<SessionData> {
  const ctx = new MeasureMetricsContext('issue-history-integration', {}) as MeasureContext<SessionData>
  ctx.contextData = {
    account,
    broadcast: { txes: [], targets: {}, queue: [], sessions: {} },
    contextCache: new Map(),
    removedMap: new Map(),
    service: 'test',
    sessionId: 'test-session',
    workspace,
    socialStringsToUsers: new Map([[account.primarySocialId, { accontUuid: account.uuid, role: account.role }]])
  }
  return ctx
}

addLocation(TEST_PLUGIN, async () => ({
  default: async () => ({
    trigger: {
      writeActivity: async (txes: Tx[], control: TriggerControl): Promise<Tx[]> =>
        txes
          .filter(
            (tx): tx is TxUpdateDoc<Issue> =>
              tx._class === core.class.TxUpdateDoc && (tx as TxUpdateDoc<Issue>).operations.priority !== undefined
          )
          .map((tx) =>
            control.txFactory.createTxCreateDoc(activity.class.DocUpdateMessage, tx.objectSpace, {
              objectId: tx.objectId,
              objectClass: tx.objectClass,
              action: 'update'
            } as unknown as Data<DocUpdateMessage>)
          )
    }
  })
}))

function model (): Tx[] {
  const txes = buildModel().getTxes()
  txes.push(
    new TxFactory(core.account.System).createTxCreateDoc(
      serverCore.class.Trigger,
      core.space.Model,
      {
        trigger: `${TEST_PLUGIN}:trigger:writeActivity`,
        txMatch: { _class: core.class.TxUpdateDoc, objectClass: tracker.class.Issue }
      } as unknown as Data<Trigger>,
      'issue-history-trigger' as Ref<Trigger>
    )
  )
  return txes
}

function createProject (id: Ref<Project>, members: AccountUuid[] = [MEMBER]): TxCreateDoc<Project> {
  return new TxFactory(core.account.System).createTxCreateDoc(
    tracker.class.Project,
    core.space.Space,
    {
      name: id,
      identifier: id,
      description: '',
      private: true,
      archived: false,
      members
    } as unknown as Data<Project>,
    id
  )
}

function createIssue (space: Ref<Project>, id = ISSUE, modifiedOn = 1): TxCreateDoc<Issue> {
  return new TxFactory(core.account.System).createTxCreateDoc(
    tracker.class.Issue,
    space,
    {
      title: 'Issue',
      description: null,
      identifier: 'TEST-1',
      number: 1,
      status: 'issue-status' as Issue['status'],
      priority: IssuePriority.NoPriority,
      component: null,
      attachedTo: tracker.ids.NoParent,
      parents: [],
      subIssues: 0,
      startDate: null,
      dueDate: null,
      estimation: 0,
      remainingTime: 0,
      reportedTime: 0,
      reports: 0,
      childInfo: []
    } as unknown as Data<Issue>,
    id,
    modifiedOn
  )
}

function update (space: Ref<Project>, operations: TxUpdateDoc<Issue>['operations'], id?: string): TxUpdateDoc<Issue> {
  const tx = new TxFactory(MEMBER_SOCIAL).createTxUpdateDoc(tracker.class.Issue, space, ISSUE, operations)
  if (id !== undefined) tx._id = id as Ref<TxUpdateDoc<Issue>>
  return tx
}

class MemoryAdapter extends DummyDbAdapter {
  private readonly db: ModelDb
  private readonly txes: Tx[] = []

  constructor (
    private readonly hierarchy: Hierarchy,
    private readonly transactions: boolean
  ) {
    super()
    this.db = new ModelDb(hierarchy)
  }

  override async findAll<T extends Doc> (
    _ctx: MeasureContext,
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: ServerFindOptions<T>
  ): Promise<FindResult<T>> {
    return await paginateInMemoryAsync(
      options,
      async (findOptions) => await this.db.findAll(_class, query, findOptions)
    )
  }

  override async rawFindAll<T extends Doc> (
    _domain: Domain,
    query: DocumentQuery<T>,
    options?: FindOptions<T>
  ): Promise<T[]> {
    return await this.db.findAll<T>(core.class.Doc, query, options)
  }

  override async rawDeleteMany<T extends Doc> (_domain: Domain, query: DocumentQuery<T>): Promise<void> {
    for (const doc of await this.db.findAll<T>(core.class.Doc, query)) this.db.delDoc(doc._id)
  }

  async getModel (_ctx: MeasureContext): Promise<Tx[]> {
    return [...this.txes]
  }

  override async tx (ctx: MeasureContext, ...txes: Tx[]): Promise<TxResult[]> {
    if (this.transactions) {
      this.txes.push(...txes)
      for (const tx of txes) this.db.addDoc(tx)
    } else {
      this.db.addTxes(ctx, txes, false)
    }
    return []
  }

  override async groupBy<T, P extends Doc> (
    _ctx: MeasureContext,
    domain: Domain,
    field: string,
    query?: DocumentQuery<P>
  ): Promise<Map<T, number>> {
    const result = new Map<T, number>()
    const docs = await this.db.findAll(core.class.Doc, query ?? {})
    for (const doc of docs.filter((doc) => this.hierarchy.getDomain(doc._class) === domain)) {
      const value = (doc as unknown as Record<string, unknown>)[field] as T
      result.set(value, (result.get(value) ?? 0) + 1)
    }
    return result
  }
}

const createMemoryAdapter: DbAdapterFactory = async (_ctx, hierarchy, url) => new MemoryAdapter(hierarchy, url === 'tx')

jest.setTimeout(120000)

describe(`issue field history on ${backend}`, () => {
  let workspace: WorkspaceIds
  let databaseUrl: string
  let pipeline: Pipeline | undefined
  let memberCtx: MeasureContext<SessionData>
  let bothCtx: MeasureContext<SessionData>
  let outsiderCtx: MeasureContext<SessionData>
  let systemCtx: MeasureContext<SessionData>
  const broadcast: BroadcastOps = { broadcast: jest.fn(), broadcastSessions: jest.fn() }
  let admin: ReturnType<typeof getDBClient> | undefined
  let mongo: ReturnType<typeof getMongoClient> | undefined

  function withDatabase (base: string, database: string): string {
    const result = new URL(base)
    result.pathname = `/${database}`
    return result.toString()
  }

  async function openPipeline (): Promise<void> {
    const metrics = new MeasureMetricsContext('issue-history-integration', {})
    const factory = createServerPipeline(
      metrics,
      databaseUrl,
      model(),
      {
        disableTriggers: false,
        usePassedCtx: true,
        adapterSecurity: false,
        externalStorage: createDummyStorageAdapter()
      },
      backend === 'memory'
        ? {
            adapters: {
              Tx: { factory: createMemoryAdapter, url: 'tx' },
              Main: { factory: createMemoryAdapter, url: 'main' }
            }
          }
        : undefined
    )
    pipeline = await factory(metrics, workspace, broadcast, null)
  }

  async function history (
    ctx: MeasureContext<SessionData>,
    params: { limit?: number, cursor?: string } = {}
  ): Promise<IssueFieldHistoryResult> {
    const result = await pipeline?.domainRequest<IssueFieldHistoryResult>(ctx, issueFieldHistoryDomain, {
      issueId: ISSUE,
      ...params
    })
    return result?.value as IssueFieldHistoryResult
  }

  const unavailable: IssueFieldHistoryResult = { events: [], unsupported: 'unavailable' }

  async function createHistoryProjects (): Promise<void> {
    await pipeline?.tx(systemCtx, [
      createProject(PROJECT_A, [BOTH, OUTSIDER]),
      createProject(PROJECT_B, [MEMBER, BOTH])
    ])
  }

  async function expectHistoryForReaders (
    expected: IssueFieldHistoryResult,
    params: { limit?: number, cursor?: string } = {}
  ): Promise<void> {
    const member = await history(memberCtx, params)
    const both = await history(bothCtx, params)
    const system = await history(systemCtx, params)
    expect(await history(outsiderCtx, params)).toEqual(unavailable)
    expect([member, both, system]).toEqual([expected, expected, expected])
  }

  function timedUpdate (
    space: Ref<Project>,
    operations: TxUpdateDoc<Issue>['operations'],
    modifiedOn: number,
    id?: string
  ): TxUpdateDoc<Issue> {
    return { ...update(space, operations, id), modifiedOn }
  }

  function estimationUpdates (count: number, includeEarlier = true): Array<TxUpdateDoc<Issue>> {
    return Array.from({ length: count }, (_, index) =>
      timedUpdate(
        PROJECT_B,
        { estimation: index },
        index === 0 && includeEarlier ? 9 : index === 1 ? 10 : 11,
        `update-${index.toString().padStart(3, '0')}`
      )
    )
  }

  async function createIssueInB (): Promise<void> {
    const create = createIssue(PROJECT_B, ISSUE, 10)
    create._id = 'create-b' as Ref<TxCreateDoc<Issue>>
    await pipeline?.tx(systemCtx, [create])
  }

  async function expectPaginatedHistory (): Promise<IssueFieldHistoryResult[]> {
    const first = await history(memberCtx)
    const second = await history(memberCtx, { cursor: first.nextCursor })
    expect(first.nextCursor).toBeDefined()
    // Compare all roles before mutating any hidden transactions.
    await expectHistoryForReaders(first)
    await expectHistoryForReaders(second, { cursor: first.nextCursor })
    expect(first.events).toHaveLength(100)
    expect(second.events).toHaveLength(1)
    expect(second.nextCursor).toBeUndefined()
    const ids = [...first.events, ...second.events].map((event) => event.tx)
    expect(new Set(ids)).toEqual(new Set(estimationUpdates(101).map((tx) => tx._id)))
    expect(ids).toHaveLength(101)
    return [first, second]
  }

  beforeAll(() => {
    registerServerPlugins()
    registerStringLoaders()
    if (backend === 'memory') return
    if (url === undefined) throw new Error(`Missing database URL for ${backend}`)
    if (backend === 'mongo') {
      mongo = getMongoClient(url)
      registerTxAdapterFactory('mongodb', createMongoTxAdapter, true)
      registerAdapterFactory('mongodb', createMongoAdapter, true)
    } else {
      admin = getDBClient(url)
      registerTxAdapterFactory('postgresql', createPostgresTxAdapter, true)
      registerAdapterFactory('postgresql', createPostgresAdapter, true)
    }
  })

  beforeEach(async () => {
    const uuid = randomUUID() as WorkspaceUuid
    workspace = { uuid, url: uuid }
    databaseUrl =
      backend === 'memory' ? 'memory' : backend === 'mongo' ? (url as string) : withDatabase(url as string, uuid)
    if (admin !== undefined) await (await admin.getClient()).unsafe(`CREATE DATABASE "${uuid}"`)
    await openPipeline()
    memberCtx = session(account(MEMBER, MEMBER_SOCIAL), workspace)
    bothCtx = session(account(BOTH, BOTH_SOCIAL), workspace)
    outsiderCtx = session(account(OUTSIDER, OUTSIDER_SOCIAL), workspace)
    systemCtx = session(systemAccount, workspace)
  })

  afterEach(async () => {
    if (workspace === undefined) return
    try {
      await pipeline?.close()
    } finally {
      if (mongo !== undefined) {
        await (await mongo.getClient()).db(workspace.uuid).dropDatabase()
      } else if (admin !== undefined) {
        await (await admin.getClient()).unsafe(`DROP DATABASE IF EXISTS "${workspace.uuid}"`)
      }
    }
  })

  afterAll(async () => {
    if (mongo !== undefined) {
      mongo.close()
      await shutdownMongo()
    }
    if (admin !== undefined) {
      await (await admin.getClient()).end()
      admin.close()
      await shutdownPostgres()
    }
  })

  it('returns edits when another readable project records its first issue', async () => {
    await pipeline?.tx(systemCtx, [
      createProject(PROJECT_A),
      createProject(PROJECT_B),
      createIssue(PROJECT_A, WARMUP_ISSUE)
    ])
    const warmup = await pipeline?.findAll(memberCtx, core.class.Tx, { objectSpace: PROJECT_A }, { limit: 1 })
    expect(warmup).toHaveLength(1)

    await pipeline?.tx(systemCtx, [createIssue(PROJECT_B)])
    await pipeline?.tx(memberCtx, [update(PROJECT_B, { priority: IssuePriority.Low })])
    const member = await history(memberCtx)
    expect(member).toEqual({
      events: [expect.objectContaining({ field: 'priority', current: IssuePriority.Low, modifiedBy: MEMBER_SOCIAL })]
    })
    const outsiderTxes = await pipeline?.findAll(outsiderCtx, core.class.Tx, { objectSpace: PROJECT_B }, { limit: 1 })
    expect(outsiderTxes).toHaveLength(0)
    expect(await history(outsiderCtx)).toEqual({ events: [], unsupported: 'unavailable' })
    expect(await history(memberCtx)).toEqual(member)
  })

  it('T1 returns updates even at or before the creation timestamp', async () => {
    await createHistoryProjects()
    await createIssueInB()
    await pipeline?.tx(systemCtx, estimationUpdates(3))
    await expectHistoryForReaders({
      events: [2, 1, 0].map((current) => expect.objectContaining({ field: 'estimation', current }))
    })
  })

  it('T2 paginates 101 updates including updates at and before creation', async () => {
    await createHistoryProjects()
    await createIssueInB()
    await pipeline?.tx(systemCtx, estimationUpdates(101))
    const [first] = await expectPaginatedHistory()

    if (backend !== 'memory') {
      await pipeline?.close()
      await openPipeline()
      await expectHistoryForReaders(first)
    }
  })

  it.each([false, true])(
    'T3 paginates exactly 100 updates plus a create (edit before creation: %s)',
    async (includeEarlier) => {
      await createHistoryProjects()
      await createIssueInB()
      await pipeline?.tx(systemCtx, estimationUpdates(100, includeEarlier))
      const first = await history(memberCtx)
      expect(first.events).toHaveLength(includeEarlier ? 99 : 100)
      expect(first.nextCursor).toBeDefined()
      await expectHistoryForReaders(first)
      await expectHistoryForReaders(
        { events: includeEarlier ? [expect.objectContaining({ field: 'estimation', current: 0 })] : [] },
        { cursor: first.nextCursor }
      )
    }
  )

  it.each([false, true])('T4 rejects an earlier stay in B before recreation (skewed: %s)', async (skewed) => {
    await createHistoryProjects()
    await pipeline?.tx(systemCtx, [createIssue(PROJECT_A, ISSUE, 10)])
    await pipeline?.tx(systemCtx, [timedUpdate(PROJECT_A, { space: PROJECT_B }, 11)])
    await pipeline?.tx(systemCtx, [timedUpdate(PROJECT_B, { estimation: 42 }, skewed ? 99 : 12)])
    await pipeline?.tx(systemCtx, [timedUpdate(PROJECT_B, { space: PROJECT_A }, skewed ? 5 : 13)])
    const remove = new TxFactory(core.account.System).createTxRemoveDoc(tracker.class.Issue, PROJECT_A, ISSUE)
    await pipeline?.tx(systemCtx, [{ ...remove, modifiedOn: 14 }])
    await pipeline?.tx(systemCtx, [createIssue(PROJECT_B, ISSUE, 15)])
    await pipeline?.tx(systemCtx, [timedUpdate(PROJECT_B, { estimation: 17 }, skewed ? 9 : 16)])
    await expectHistoryForReaders(unavailable)
  })

  it.each([false, true])('T5 paginates after a move from A (earlier lifetime in A: %s)', async (earlierLifetime) => {
    await createHistoryProjects()
    const origin = createIssue(PROJECT_A)
    const remove = new TxFactory(core.account.System).createTxRemoveDoc(tracker.class.Issue, PROJECT_A, ISSUE)
    if (earlierLifetime) {
      await pipeline?.tx(systemCtx, [origin])
      await pipeline?.tx(systemCtx, [remove])
    }
    await pipeline?.tx(systemCtx, [createIssue(PROJECT_A)])
    await pipeline?.tx(systemCtx, [timedUpdate(PROJECT_A, { space: PROJECT_B }, 11)])
    await pipeline?.tx(systemCtx, estimationUpdates(101))
    const before = await expectPaginatedHistory()

    if (earlierLifetime) {
      const storage = pipeline?.context.lowLevelStorage
      expect(storage).toBeDefined()
      await storage?.rawDeleteMany<Tx>(DOMAIN_TX, { _id: origin._id })
      expect(await expectPaginatedHistory()).toEqual(before)
      await storage?.rawDeleteMany<Tx>(DOMAIN_TX, { _id: remove._id })
      expect(await expectPaginatedHistory()).toEqual(before)
    }
  })

  it('T6 rejects same-project delete and recreation with skewed timestamps', async () => {
    await createHistoryProjects()
    await createIssueInB()
    await pipeline?.tx(systemCtx, [timedUpdate(PROJECT_B, { estimation: 23 }, 23)])
    const remove = new TxFactory(core.account.System).createTxRemoveDoc(tracker.class.Issue, PROJECT_B, ISSUE)
    await pipeline?.tx(systemCtx, [{ ...remove, modifiedOn: 20 }])
    await pipeline?.tx(systemCtx, [createIssue(PROJECT_B, ISSUE, 20)])
    await expectHistoryForReaders(unavailable)
  })

  it('T6 rejects a move out of B and back even within one lifetime', async () => {
    await createHistoryProjects()
    await createIssueInB()
    await pipeline?.tx(systemCtx, [timedUpdate(PROJECT_B, { estimation: 23 }, 23)])
    await pipeline?.tx(systemCtx, [timedUpdate(PROJECT_B, { space: PROJECT_A }, 24)])
    await pipeline?.tx(systemCtx, [timedUpdate(PROJECT_A, { space: PROJECT_B }, 25)])
    await expectHistoryForReaders(unavailable)
  })

  it('T7 rejects a continuation issued before a move out of B and back', async () => {
    await createHistoryProjects()
    await createIssueInB()
    await pipeline?.tx(systemCtx, estimationUpdates(101))
    const first = await history(memberCtx)
    expect(first.events).toHaveLength(100)
    expect(first.nextCursor).toBeDefined()
    await expectHistoryForReaders(first)
    await pipeline?.tx(systemCtx, [timedUpdate(PROJECT_B, { space: PROJECT_A }, 24)])
    await pipeline?.tx(systemCtx, [timedUpdate(PROJECT_A, { space: PROJECT_B }, 25)])
    await expectHistoryForReaders(unavailable, { cursor: first.nextCursor })
  })

  it('T8 returns only B edits after a move from A', async () => {
    await createHistoryProjects()
    await pipeline?.tx(systemCtx, [createIssue(PROJECT_A)])
    await pipeline?.tx(systemCtx, [timedUpdate(PROJECT_A, { priority: IssuePriority.High }, 2)])
    await pipeline?.tx(systemCtx, [timedUpdate(PROJECT_A, { space: PROJECT_B }, 3)])
    await pipeline?.tx(systemCtx, [timedUpdate(PROJECT_B, { dueDate: 123 }, 4)])
    await expectHistoryForReaders({ events: [expect.objectContaining({ field: 'dueDate', current: 123 })] })
  })

  it('T9 denies document guests and members whose access was revoked', async () => {
    await createHistoryProjects()
    await createIssueInB()
    await pipeline?.tx(systemCtx, [timedUpdate(PROJECT_B, { estimation: 23 }, 23)])
    const before = await history(memberCtx)
    expect(before.events).toHaveLength(1)
    await expectHistoryForReaders(before)
    const guest = session({ ...account(MEMBER, MEMBER_SOCIAL), role: AccountRole.DocGuest }, workspace)
    expect(await history(guest)).toEqual(unavailable)
    await pipeline?.tx(systemCtx, [
      new TxFactory(core.account.System).createTxUpdateDoc(tracker.class.Project, core.space.Space, PROJECT_B, {
        members: [BOTH]
      })
    ])
    expect(await history(memberCtx)).toEqual(unavailable)
    expect(await history(bothCtx)).toEqual(before)
    expect(await history(systemCtx)).toEqual(before)
  })

  it('T10 allows a space update that keeps the issue in B', async () => {
    await createHistoryProjects()
    await createIssueInB()
    await pipeline?.tx(systemCtx, [timedUpdate(PROJECT_B, { space: PROJECT_B }, 11)])
    await pipeline?.tx(systemCtx, [timedUpdate(PROJECT_B, { estimation: 23 }, 23)])
    await expectHistoryForReaders({ events: [expect.objectContaining({ field: 'estimation', current: 23 })] })
  })

  it('applies transaction-space predicates and refreshes access for a warm session', async () => {
    const projects = [PROJECT_A, PROJECT_B, PROJECT_C, PROJECT_D]
    await pipeline?.tx(systemCtx, [
      ...projects.map((space) => createProject(space, [space === PROJECT_D ? OUTSIDER : MEMBER])),
      ...projects.map((space, index) => createIssue(space, `scoped-issue-${index}` as Ref<Issue>))
    ])
    const scopes = async (
      ctx: MeasureContext<SessionData>,
      objectSpace?: DocumentQuery<Tx>['objectSpace']
    ): Promise<string[]> => {
      const txes = await pipeline?.findAll(
        ctx,
        core.class.Tx,
        { objectClass: tracker.class.Issue, ...(objectSpace === undefined ? {} : { objectSpace }) },
        { limit: 10 }
      )
      return (txes ?? []).map((tx) => tx.objectSpace).sort()
    }

    expect(await scopes(memberCtx)).toEqual([PROJECT_A, PROJECT_B, PROJECT_C])
    expect(await scopes(outsiderCtx)).toEqual([PROJECT_D])
    const combined = { $in: projects, $nin: [PROJECT_B], $ne: PROJECT_C }
    expect(await scopes(memberCtx, combined)).toEqual([PROJECT_A])
    expect(await scopes(outsiderCtx, combined)).toEqual([PROJECT_D])
    expect(await scopes(memberCtx, { $nin: [PROJECT_B], $ne: PROJECT_C })).toEqual([PROJECT_A])
    expect(await scopes(outsiderCtx, { $nin: [PROJECT_B], $ne: PROJECT_C })).toEqual([PROJECT_D])

    await pipeline?.tx(systemCtx, [
      new TxFactory(core.account.System).createTxUpdateDoc(tracker.class.Project, core.space.Space, PROJECT_A, {
        members: []
      })
    ])
    expect(await scopes(memberCtx)).toEqual([PROJECT_B, PROJECT_C])
    expect(await scopes(memberCtx, PROJECT_A)).toEqual([])
    expect(await scopes(memberCtx, combined)).toEqual([])
    expect(await scopes(outsiderCtx, combined)).toEqual([PROJECT_D])
  })

  it('keeps replay reads stable when enabled triggers write activity documents', async () => {
    await pipeline?.tx(systemCtx, [createProject(PROJECT_A), createIssue(PROJECT_A)])
    await pipeline?.tx(memberCtx, [update(PROJECT_A, { priority: IssuePriority.Urgent })])
    expect(await pipeline?.findAll(systemCtx, activity.class.DocUpdateMessage, {})).toHaveLength(1)
    const first = await history(memberCtx)
    expect(first.events).toEqual([expect.objectContaining({ field: 'priority', current: IssuePriority.Urgent })])
    const txCount = (await pipeline?.findAll(systemCtx, core.class.Tx, {}))?.length
    const broadcastCount = (broadcast.broadcast as jest.Mock).mock.calls.length
    expect(await history(memberCtx)).toEqual(first)
    expect(await history(memberCtx)).toEqual(first)
    expect((await pipeline?.findAll(systemCtx, core.class.Tx, {}))?.length).toBe(txCount)
    expect((broadcast.broadcast as jest.Mock).mock.calls).toHaveLength(broadcastCount)
  })
})
