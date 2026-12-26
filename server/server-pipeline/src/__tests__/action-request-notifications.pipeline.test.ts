// SPDX-License-Identifier: EPL-2.0

import actionRequest, {
  actionRequestId,
  ActionRequestStatus,
  type ActionRequest,
  type ActionRequestReminderMessage,
  type ActionRequestReminderSettings
} from '@hcengineering/action-request'
import { createRestTxOperations } from '@hcengineering/api-client'
import chunter, { type ChatMessage, type ThreadMessage } from '@hcengineering/chunter'
import contact, { type Employee, type Person, type SocialIdentity } from '@hcengineering/contact'
import core, {
  AccountRole,
  DOMAIN_SPACE,
  MeasureMetricsContext,
  TxFactory,
  TxOperations,
  TxProcessor,
  matchQuery,
  systemAccount,
  systemAccountUuid,
  toFindResult,
  type Account,
  type AccountUuid,
  type Class,
  type Client,
  type Data,
  type Doc,
  type Domain,
  type DocumentQuery,
  type FindOptions,
  type FindResult,
  type Hierarchy,
  type MeasureContext,
  type PersonId,
  type PluginConfiguration,
  type Ref,
  type SessionData,
  type SpaceType,
  type Tx,
  type TxApplyIf,
  type TxCUD,
  type TxCreateDoc,
  type TxMixin,
  type TxResult,
  type TxUpdateDoc,
  type WorkspaceUuid
} from '@hcengineering/core'
import buildModel from '@hcengineering/model-all'
import platform, { PlatformError } from '@hcengineering/platform'
import { randomUUID } from 'node:crypto'
import { createMongoAdapter, createMongoTxAdapter, getMongoClient, shutdownMongo } from '@hcengineering/mongo'
import { createPostgresAdapter, createPostgresTxAdapter } from '@hcengineering/postgres'
import { getDBClient, shutdownPostgres } from '@hcengineering/postgres-base'
import notification, { type InboxNotification } from '@hcengineering/notification'
import {
  DummyDbAdapter,
  DummyStorageAdapter,
  SessionDataImpl,
  type DbAdapterFactory,
  type Pipeline,
  type PlatformQueue,
  QueueTopic
} from '@hcengineering/server-core'
import { deliverActionRequestReminder } from '@hcengineering/server-action-request-resources'
import task from '@hcengineering/task'
import tracker, { type Issue, type IssueStatus, type Project } from '@hcengineering/tracker'
import { registerStringLoaders } from '../internationalization'
import { createEmptyBroadcastOps, createServerPipeline } from '../pipeline'
import { registerServerPlugins } from '../serverPlugins'

const requesterAccount = '00000000-0000-4000-8000-000000000101' as AccountUuid
const assigneeAccount = '00000000-0000-4000-8000-000000000102' as AccountUuid
const guestAccount = '00000000-0000-4000-8000-000000000103' as AccountUuid
const requester = 'action-request-test:requester' as Ref<Person>
const assignee = 'action-request-test:assignee' as Ref<Person>
const guest = 'action-request-test:guest' as Ref<Person>
const projectId = 'action-request-test:project' as Ref<Project>
const issueId = 'action-request-test:issue' as Ref<Issue>
const commentId = 'action-request-test:comment' as Ref<ChatMessage>
const projectType = 'action-request-test:project-type' as Ref<SpaceType>
const kind = 'action-request-test:kind' as Issue['kind']
const status = 'action-request-test:status' as Ref<IssueStatus>

const roles = new Map<AccountUuid, AccountRole>()

function cast<T> (value: unknown): T {
  return value as T
}

function social (account: AccountUuid): PersonId {
  return `action-request-test:social-${account}` as PersonId
}

function personOf (account: AccountUuid): Ref<Person> {
  switch (account) {
    case requesterAccount:
      return requester
    case assigneeAccount:
      return assignee
    default:
      return guest
  }
}

function account (uuid: AccountUuid, role: AccountRole): Account {
  return { uuid, role, primarySocialId: social(uuid), socialIds: [social(uuid)], fullSocialIds: [] }
}

class MemoryStore {
  readonly docs: Doc[] = []
  readonly txes: Tx[] = []
}

class MemoryAdapter extends DummyDbAdapter {
  constructor (
    readonly hierarchy: Hierarchy,
    readonly store: MemoryStore
  ) {
    super()
  }

  async getModel (): Promise<Tx[]> {
    return []
  }

  override helper (): ReturnType<DummyDbAdapter['helper']> {
    return {
      ...super.helper(),
      listDomains: async () => new Set(this.store.docs.map((doc) => this.hierarchy.getDomain(doc._class))),
      estimatedCount: async (domain) => this.inDomain(domain).length
    }
  }

  private inDomain (domain: Domain): Doc[] {
    return this.store.docs.filter((doc) => this.hierarchy.findDomain(doc._class) === domain)
  }

  override async findAll<T extends Doc> (
    ctx: MeasureContext,
    cls: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: FindOptions<T>
  ): Promise<FindResult<T>> {
    let docs = matchQuery(this.store.docs, query, cls, this.hierarchy) as T[]
    const total = docs.length
    if (options?.limit !== undefined) docs = docs.slice(0, options.limit)
    return toFindResult(structuredClone(docs), total)
  }

  override async rawFindAll<T extends Doc> (
    domain: Domain,
    query: DocumentQuery<T>,
    options?: FindOptions<T>
  ): Promise<T[]> {
    const docs = matchQuery(this.inDomain(domain), query, core.class.Doc, this.hierarchy) as T[]
    return structuredClone(options?.limit === undefined ? docs : docs.slice(0, options.limit))
  }

  override async load (ctx: MeasureContext, domain: Domain, ids: Array<Ref<Doc>>): Promise<Doc[]> {
    return structuredClone(this.inDomain(domain).filter((doc) => ids.includes(doc._id)))
  }

  override async upload (ctx: MeasureContext, domain: Domain, docs: Doc[]): Promise<void> {
    for (const doc of docs) {
      const index = this.store.docs.findIndex((row) => row._id === doc._id)
      if (index === -1) this.store.docs.push(structuredClone(doc))
      else this.store.docs[index] = structuredClone(doc)
    }
  }

  override async tx (ctx: MeasureContext, ...txes: Tx[]): Promise<TxResult[]> {
    for (const tx of txes) {
      const cud = tx as TxCUD<Doc>
      const domain = this.hierarchy.findDomain(cud.objectClass)
      const index = this.store.docs.findIndex(
        (doc) => doc._id === cud.objectId && this.hierarchy.findDomain(doc._class) === domain
      )
      if (tx._class === core.class.TxCreateDoc) {
        const doc = TxProcessor.createDoc2Doc(tx as TxCreateDoc<Doc>)
        if (index === -1) this.store.docs.push(doc)
        else this.store.docs[index] = doc
      } else if (tx._class === core.class.TxUpdateDoc && index !== -1) {
        TxProcessor.updateDoc2Doc(this.store.docs[index], tx as TxUpdateDoc<Doc>)
      } else if (tx._class === core.class.TxMixin && index !== -1) {
        TxProcessor.updateMixin4Doc(this.store.docs[index], tx as TxMixin<Doc, Doc>)
      } else if (tx._class === core.class.TxRemoveDoc && index !== -1) {
        this.store.docs.splice(index, 1)
      }
    }
    return []
  }

  override async groupBy<T, P extends Doc> (
    ctx: MeasureContext,
    domain: Domain,
    field: string,
    _query?: DocumentQuery<P>
  ): Promise<Map<T, number>> {
    const groups = new Map<T, number>()
    for (const doc of this.inDomain(domain)) {
      const value = Reflect.get(doc, field) as T
      groups.set(value, (groups.get(value) ?? 0) + 1)
    }
    return groups
  }
}

class JournalAdapter extends MemoryAdapter {
  override async findAll<T extends Doc> (
    ctx: MeasureContext,
    cls: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: FindOptions<T>
  ): Promise<FindResult<T>> {
    const docs = matchQuery(this.store.txes, query, cls, this.hierarchy) as T[]
    return toFindResult(structuredClone(options?.limit === undefined ? docs : docs.slice(0, options.limit)))
  }

  override async tx (ctx: MeasureContext, ...txes: Tx[]): Promise<TxResult[]> {
    this.store.txes.push(...txes)
    return []
  }
}

let store: MemoryStore
const adapterFactory: DbAdapterFactory = async (_ctx, hierarchy, url) =>
  url === 'journal' ? new JournalAdapter(hierarchy, store) : new MemoryAdapter(hierarchy, store)

describe('action request notifications through the production pipeline', () => {
  let pipeline: Pipeline | undefined
  const sendTimers = jest.fn(
    async (
      _ctx: MeasureContext,
      _workspace: WorkspaceUuid,
      _messages: Array<{ type: string, data?: ActionRequestReminderMessage }>
    ) => {}
  )
  let cleanup: (() => Promise<void>) | undefined

  beforeEach(async () => {
    sendTimers.mockClear()
    roles.clear()
    roles.set(requesterAccount, AccountRole.User)
    roles.set(assigneeAccount, AccountRole.User)
    roles.set(guestAccount, AccountRole.Guest)
    store = new MemoryStore()
    registerServerPlugins()
    registerStringLoaders()
    const ctx = new MeasureMetricsContext('action-request-notifications', {})
    let dbUrl = 'memory://action-request-notifications'
    let mainFactory = adapterFactory
    let txFactory = adapterFactory
    const workspace = randomUUID() as WorkspaceUuid
    const uri = process.env.ACTION_REQUEST_DB_URL
    if (uri !== undefined) {
      dbUrl = uri
      if (uri.startsWith('mongodb:')) {
        mainFactory = createMongoAdapter
        txFactory = createMongoTxAdapter
        cleanup = async () => {
          const ref = getMongoClient(uri)
          await (await ref.getClient()).db(workspace).dropDatabase()
          ref.close()
          await shutdownMongo()
        }
      } else {
        const ref = getDBClient(uri)
        const sql = await ref.getClient()
        await sql`CREATE DATABASE ${sql(workspace)}`
        const url = new URL(uri)
        url.pathname = '/' + workspace
        dbUrl = url.toString()
        mainFactory = createPostgresAdapter
        txFactory = createPostgresTxAdapter
        cleanup = async () => {
          const [{ version }] = await sql`SELECT version() AS version`
          if (String(version).includes('CockroachDB')) await sql`DROP DATABASE IF EXISTS ${sql(workspace)} CASCADE`
          else await sql`DROP DATABASE IF EXISTS ${sql(workspace)} WITH (FORCE)`
          ref.close()
          await shutdownPostgres()
        }
      }
    }
    const model = buildModel().getTxes()
    model.push(
      new TxFactory(core.account.System).createTxUpdateDoc(
        core.class.PluginConfiguration,
        core.space.Model,
        `plugin-configuration-${actionRequestId}` as Ref<PluginConfiguration>,
        { enabled: true }
      )
    )
    pipeline = await createServerPipeline(
      ctx,
      dbUrl,
      model,
      {
        usePassedCtx: true,
        externalStorage: new DummyStorageAdapter(),
        queue: cast<PlatformQueue>({
          getProducer: (_ctx: MeasureContext, topic: string) => ({
            send: topic === QueueTopic.TimeMachine ? sendTimers : async () => {}
          })
        })
      },
      {
        adapters: {
          Main: { factory: mainFactory, url: dbUrl },
          Tx: { factory: txFactory, url: uri === undefined ? 'journal' : dbUrl }
        }
      }
    )(ctx, { uuid: workspace, url: 'synthetic' }, createEmptyBroadcastOps(), null)
    await seed()
  }, 60_000)

  afterEach(async () => {
    await pipeline?.close()
    await cleanup?.()
    cleanup = undefined
  }, 60_000)

  function current (): Pipeline {
    if (pipeline === undefined) throw new Error('Pipeline fixture unavailable')
    return pipeline
  }

  function ctxFor (current: Account): MeasureContext<SessionData> {
    const p = currentPipeline()
    const ctx = new MeasureMetricsContext('action-request-notification-session', {}) as MeasureContext<SessionData>
    const users = new Map<PersonId, { accontUuid: AccountUuid, role: AccountRole }>()
    for (const [uuid, role] of roles) users.set(social(uuid), { accontUuid: uuid, role })
    ctx.contextData = new SessionDataImpl(
      current,
      '',
      false,
      undefined,
      p.context.workspace,
      false,
      undefined,
      undefined,
      p.context.modelDb,
      users,
      'test'
    )
    return ctx
  }

  function currentPipeline (): Pipeline {
    return current()
  }

  async function seed (): Promise<void> {
    const p = current()
    const system = ctxFor(account(systemAccountUuid, AccountRole.Owner))
    const model = [
      new TxFactory(core.account.System).createTxCreateDoc(
        core.class.SpaceType,
        core.space.Model,
        cast<never>({ name: 'Action request project', targetClass: tracker.class.Project }),
        projectType
      ),
      new TxFactory(core.account.System).createTxCreateDoc(
        task.class.TaskType,
        core.space.Model,
        cast<never>({ parent: projectType, statuses: [status] }),
        kind
      ),
      new TxFactory(core.account.System).createTxCreateDoc(
        tracker.class.IssueStatus,
        core.space.Model,
        cast<never>({ name: 'Open', category: task.statusCategory.Active }),
        status
      )
    ]
    p.context.modelDb.addTxes(system, model, false)
    const base = { modifiedBy: core.account.System, modifiedOn: 1, space: core.space.Space }
    const spaceData = { description: '', private: false, archived: false, members: [] as AccountUuid[] }
    await p.context.lowLevelStorage!.upload(system, DOMAIN_SPACE, [
      cast<Doc>({ ...base, ...spaceData, _id: core.space.Space, _class: core.class.Space, name: 'Root' }),
      ...[
        core.space.Tx,
        core.space.DerivedTx,
        core.space.Workspace,
        core.space.Configuration,
        contact.space.Contacts
      ].map((_id) => cast<Doc>({ ...base, ...spaceData, _id, _class: core.class.SystemSpace, name: _id })),
      cast<Project>({
        ...base,
        _id: projectId,
        _class: tracker.class.Project,
        name: 'Action requests',
        description: '',
        identifier: 'AR',
        sequence: 1,
        type: projectType,
        private: true,
        archived: false,
        members: [requesterAccount, assigneeAccount, guestAccount],
        owners: [requesterAccount]
      }),
      ...[requesterAccount, assigneeAccount, guestAccount].map((accountUuid) =>
        cast<Doc>({
          ...base,
          _id: `action-request-test:person-space-${accountUuid}`,
          _class: contact.class.PersonSpace,
          name: accountUuid,
          description: '',
          private: false,
          archived: false,
          members: [accountUuid],
          person: personOf(accountUuid)
        })
      )
    ])
    await p.context.lowLevelStorage!.upload(
      system,
      'contact' as Domain,
      [requesterAccount, assigneeAccount, guestAccount].map((accountUuid) =>
        cast<Employee>({
          ...base,
          space: contact.space.Contacts,
          _id: personOf(accountUuid),
          _class: contact.class.Person,
          name: accountUuid,
          personUuid: accountUuid,
          [contact.mixin.Employee]: { active: true, role: 'USER' }
        })
      )
    )
    await p.context.lowLevelStorage!.upload(
      system,
      'channel' as Domain,
      [requesterAccount, assigneeAccount, guestAccount].map((accountUuid) =>
        cast<SocialIdentity>({
          ...base,
          space: contact.space.Contacts,
          _id: social(accountUuid),
          _class: contact.class.SocialIdentity,
          attachedTo: personOf(accountUuid),
          attachedToClass: contact.class.Person,
          collection: 'socialIds',
          type: contact.channelProvider.Email,
          value: `${accountUuid}@example.invalid`,
          verifiedOn: 1
        })
      )
    )
    await p.context.lowLevelStorage!.upload(system, 'task' as Domain, [
      cast<Issue>({
        ...base,
        _id: issueId,
        _class: tracker.class.Issue,
        space: projectId,
        title: 'Notification target',
        identifier: 'AR-1',
        status,
        kind,
        assignee: null,
        attachedTo: tracker.ids.NoParent,
        attachedToClass: tracker.class.Issue,
        parents: []
      })
    ])
    await p.context.lowLevelStorage!.upload(system, 'activity' as Domain, [
      cast<ChatMessage>({
        ...base,
        _id: commentId,
        _class: chunter.class.ChatMessage,
        space: projectId,
        attachedTo: issueId,
        attachedToClass: tracker.class.Issue,
        collection: 'comments',
        message: '<p>Please respond</p>'
      })
    ])
  }

  async function drain (ctx: MeasureContext<SessionData>): Promise<void> {
    for (let pass = 0; pass < 10 && (ctx.contextData.asyncRequests?.length ?? 0) > 0; pass++) {
      const callbacks = ctx.contextData.asyncRequests!
      ctx.contextData.asyncRequests = []
      for (const callback of callbacks) await callback(ctx)
    }
    expect(ctx.contextData.asyncRequests ?? []).toHaveLength(0)
  }

  function createRequest (
    recipient: Ref<Person>,
    id = 'action-request-test:request',
    requesterPerson: Ref<Person> = requester,
    reminderSettings: ActionRequestReminderSettings = {}
  ): TxCUD<ActionRequest> {
    const requestingAccount =
      requesterPerson === requester ? requesterAccount : requesterPerson === assignee ? assigneeAccount : guestAccount
    const factory = new TxFactory(social(requestingAccount))
    const created = factory.createTxCreateDoc(
      actionRequest.class.ActionRequest,
      projectId,
      {
        ...reminderSettings,
        kind: 'response',
        requester: requesterPerson,
        assignee: recipient,
        status: ActionRequestStatus.Pending,
        message: commentId,
        viaMention: false,
        attachedTo: issueId,
        attachedToClass: actionRequest.mixin.ActionRequestTarget,
        collection: 'actionRequests'
      },
      id as Ref<ActionRequest>
    )
    const attributes: Partial<Data<ActionRequest>> = created.attributes
    delete attributes.attachedTo
    delete attributes.attachedToClass
    delete attributes.collection
    return factory.createTxCollectionCUD(
      actionRequest.mixin.ActionRequestTarget,
      issueId,
      projectId,
      'actionRequests',
      created
    )
  }

  async function inbox (): Promise<InboxNotification[]> {
    return [
      ...(await current().findAll(
        ctxFor(account(systemAccountUuid, AccountRole.Owner)),
        notification.class.InboxNotification,
        {}
      ))
    ]
  }

  it.each([AccountRole.Guest, AccountRole.User, AccountRole.ReadOnlyGuest])(
    'rejects a non-party project member with role %s before persistence',
    async (role) => {
      roles.set(guestAccount, role)
      await current().tx(ctxFor(account(requesterAccount, AccountRole.User)), [createRequest(assignee)])
      const tx = new TxFactory(social(guestAccount)).createTxUpdateDoc(
        actionRequest.class.ActionRequest,
        projectId,
        'action-request-test:request' as Ref<ActionRequest>,
        { status: ActionRequestStatus.Completed }
      )
      const before = await current().context.lowLevelStorage!.rawFindAll('action-request' as Domain, {})
      let failure: unknown
      try {
        await current().tx(ctxFor(account(guestAccount, role)), [tx])
      } catch (error) {
        failure = error
      }
      expect(await current().context.lowLevelStorage!.rawFindAll('action-request' as Domain, {})).toEqual(before)
      expect(failure).toMatchObject({ status: { code: platform.status.Forbidden } })
    }
  )

  it('checks TxApplyIf children before persistence', async () => {
    await current().tx(ctxFor(account(requesterAccount, AccountRole.User)), [createRequest(assignee)])
    const factory = new TxFactory(social(guestAccount))
    const update = factory.createTxUpdateDoc(
      actionRequest.class.ActionRequest,
      projectId,
      'action-request-test:request' as Ref<ActionRequest>,
      { status: ActionRequestStatus.Completed }
    )
    const tx = factory.createTxApplyIf(projectId, 'action-request-guard', [], [], [update], undefined)
    await expect(current().tx(ctxFor(account(guestAccount, AccountRole.Guest)), [tx])).rejects.toMatchObject({
      status: { code: platform.status.Forbidden }
    })
  })

  it('allows party transitions and server-derived completion data and counters', async () => {
    await current().tx(ctxFor(account(requesterAccount, AccountRole.User)), [createRequest(assignee)])
    for (const [uuid, next] of [
      [assigneeAccount, ActionRequestStatus.Responded],
      [requesterAccount, ActionRequestStatus.Completed]
    ] as const) {
      const actor = ctxFor(account(uuid, AccountRole.User))
      await current().tx(actor, [
        new TxFactory(social(uuid)).createTxUpdateDoc(
          actionRequest.class.ActionRequest,
          projectId,
          'action-request-test:request' as Ref<ActionRequest>,
          { status: next }
        )
      ])
      await drain(actor)
    }
    const requests = await current().findAll(
      ctxFor(account(systemAccountUuid, AccountRole.Owner)),
      actionRequest.class.ActionRequest,
      {}
    )
    expect(requests[0]).toMatchObject({ status: ActionRequestStatus.Completed, resolvedOn: expect.any(Number) })
  })

  it('rejects client counter writes, including requester writes', async () => {
    const tx = new TxFactory(social(requesterAccount)).createTxUpdateDoc(
      tracker.class.Issue,
      projectId,
      issueId,
      cast<never>({ openActionRequests: 9 })
    )
    await expect(current().tx(ctxFor(account(requesterAccount, AccountRole.User)), [tx])).rejects.toMatchObject({
      status: { code: platform.status.Forbidden }
    })
  })

  it.each(['create', 'update'] as const)(
    'rejects read-only guest project members before request %s',
    async (operation) => {
      const readonly = ctxFor(account(guestAccount, AccountRole.ReadOnlyGuest))
      const requesterContext = ctxFor(account(requesterAccount, AccountRole.User))
      const tx =
        operation === 'create'
          ? createRequest(assignee, 'action-request-test:readonly-create', guest)
          : new TxFactory(social(guestAccount)).createTxUpdateDoc(
              actionRequest.class.ActionRequest,
              projectId,
              'action-request-test:request' as Ref<ActionRequest>,
              { status: ActionRequestStatus.Responded }
            )
      if (operation === 'update') await current().tx(requesterContext, [createRequest(guest)])

      await expect(current().tx(readonly, [tx])).rejects.toMatchObject({
        status: { code: platform.status.Forbidden }
      })

      const requests = await current().findAll(
        ctxFor(account(systemAccountUuid, AccountRole.Owner)),
        actionRequest.class.ActionRequest,
        {}
      )
      if (operation === 'create') expect(requests).toHaveLength(0)
      else expect(requests[0]).toMatchObject({ status: ActionRequestStatus.Pending })
    }
  )

  it('delivers exactly one creation notification to the recipient and none to the requester', async () => {
    const actor = ctxFor(account(requesterAccount, AccountRole.User))
    expect(current().context.hierarchy.findDomain(actionRequest.mixin.ActionRequestTarget)).toBe('task')
    expect(await current().context.lowLevelStorage!.rawFindAll('task' as Domain, { _id: issueId })).toHaveLength(1)
    await current().tx(actor, [createRequest(assignee)])
    await drain(actor)

    const notifications = await inbox()
    expect(notifications).toHaveLength(1)
    expect(notifications[0]).toMatchObject({
      user: assigneeAccount,
      objectId: issueId,
      objectClass: tracker.class.Issue,
      types: [actionRequest.ids.ResponseRequested],
      message: actionRequest.string.ResponseRequested
    })
    expect(notifications.filter((entry) => entry.user === requesterAccount)).toHaveLength(0)
    expect(notifications.filter((entry) => entry.user === guestAccount)).toHaveLength(0)
  })

  function operationsFor (actor: Account): TxOperations {
    const p = current()
    const adapter: Pick<Client, 'getHierarchy' | 'getModel' | 'findOne' | 'findAll' | 'tx'> = {
      getHierarchy: () => p.context.hierarchy,
      getModel: () => p.context.modelDb,
      findOne: async (cls, query, options) => {
        const [doc] = await p.findAll(ctxFor(actor), cls, query, { ...options, limit: 1 })
        if (doc === undefined) return undefined
        // The REST client restores simple query values omitted by LookupMiddleware.
        const matched = Object.entries(query).filter(
          ([, value]) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
        )
        return Object.assign(Object.fromEntries(matched), doc)
      },
      findAll: async (cls, query, options) => await p.findAll(ctxFor(actor), cls, query, options),
      tx: async (tx) => await p.tx(ctxFor(actor), [tx])
    }
    return new TxOperations(cast<Client>(adapter), actor.primarySocialId)
  }

  async function deliverAt (message: ActionRequestReminderMessage, at = message.targetDate): Promise<void> {
    const clock = jest.spyOn(Date, 'now').mockReturnValue(at)
    try {
      await deliverActionRequestReminder(
        operationsFor(account(systemAccountUuid, AccountRole.Owner)),
        message,
        async () => {}
      )
    } finally {
      clock.mockRestore()
    }
  }

  async function upcomingTimers (settings: ActionRequestReminderSettings = {}): Promise<ActionRequestReminderMessage[]> {
    const actor = ctxFor(account(requesterAccount, AccountRole.User))
    const tx = createRequest(assignee, undefined, requester, {
      reminderEnabled: true,
      reminderInterval: 1,
      reminderIntervalUnit: 'hours',
      reminderLimit: 2,
      ...settings
    })
    await current().tx(actor, [tx])
    await drain(actor)
    return sendTimers.mock.calls.flatMap(([, , messages]) =>
      messages.flatMap(({ data }) => (data === undefined ? [] : [data]))
    )
  }

  it('delivers one scheduled inbox reminder across redelivery and cancels the next slot when disabled', async () => {
    const system = ctxFor(account(systemAccountUuid, AccountRole.Owner))
    const factory = new TxFactory(core.account.System)
    await current().tx(system, [
      factory.createTxCreateDoc(
        actionRequest.class.WorkspaceActionRequestSettings,
        core.space.Workspace,
        {
          enabled: true,
          reminderEnabled: true,
          reminderInterval: 1,
          reminderIntervalUnit: 'hours',
          reminderLimit: 2
        },
        actionRequest.ids.WorkspaceActionRequestSettings
      )
    ])

    const actor = ctxFor(account(requesterAccount, AccountRole.User))
    await current().tx(actor, [createRequest(assignee)])
    await drain(actor)
    const requestId = 'action-request-test:request' as Ref<ActionRequest>
    const [request] = await current().findAll(system, actionRequest.class.ActionRequest, { _id: requestId })
    expect(request).toMatchObject({ reminderInterval: 1, reminderIntervalUnit: 'hours', reminderLimit: 2 })
    expect(sendTimers).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), [
      expect.objectContaining({ data: expect.objectContaining({ kind: 'actionRequestReminder', sequence: 1 }) }),
      expect.objectContaining({ data: expect.objectContaining({ kind: 'actionRequestReminder', sequence: 2 }) })
    ])

    const timers = sendTimers.mock.lastCall?.[2]
    const first = timers?.[0]?.data
    const next = timers?.[1]?.data
    if (first === undefined || next === undefined) throw new Error('Expected two scheduled reminders')
    const clock = jest.spyOn(Date, 'now').mockReturnValue(first.targetDate)
    try {
      await Promise.all([
        deliverActionRequestReminder(
          operationsFor(account(systemAccountUuid, AccountRole.Owner)),
          first,
          async () => {}
        ),
        deliverActionRequestReminder(
          operationsFor(account(systemAccountUuid, AccountRole.Owner)),
          first,
          async () => {}
        )
      ])
    } finally {
      clock.mockRestore()
    }
    await deliverAt(first)
    const reminders = (await inbox()).filter(({ _id }) => _id.startsWith('actionRequestReminderInbox:'))
    expect(reminders).toHaveLength(1)
    expect(reminders[0].types).toBeUndefined()

    const edit = new TxFactory(social(requesterAccount))
    await current().tx(actor, [
      edit.createTxUpdateDoc(actionRequest.class.ActionRequest, projectId, requestId, { reminderInterval: 3 })
    ])
    await drain(actor)
    const rescheduled = sendTimers.mock.lastCall?.[2][0]?.data
    if (rescheduled === undefined) throw new Error('Expected the edited schedule')
    expect(rescheduled).toMatchObject({ sequence: 2, targetDate: first.targetDate + 3 * 3_600_000 })
    expect(rescheduled.id).not.toBe(next.id)
    await deliverAt(next)

    await current().tx(actor, [
      edit.createTxUpdateDoc(actionRequest.class.ActionRequest, projectId, requestId, { reminderEnabled: false })
    ])
    await drain(actor)
    expect(sendTimers).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), [
      expect.objectContaining({ type: 'cancel' })
    ])
    await deliverAt(rescheduled)
    await current().tx(actor, [
      edit.createTxUpdateDoc(actionRequest.class.ActionRequest, projectId, requestId, {
        status: ActionRequestStatus.Completed
      })
    ])
    await drain(actor)
    expect(sendTimers).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), [
      expect.objectContaining({ type: 'cancel' })
    ])
    expect((await inbox()).filter(({ _id }) => _id.startsWith('actionRequestReminderInbox:'))).toHaveLength(1)
  })

  it.each([
    { outage: '3 minutes', late: 3 * 60_000, interval: 1, delivered: 1 },
    { outage: '6 hours at half the interval', late: 6 * 3_600_000, interval: 12, delivered: 1 },
    { outage: '6 hours past half the interval', late: 6 * 3_600_000, interval: 8, delivered: 0 },
    { outage: '13 hours past the grace cap', late: 13 * 3_600_000, interval: 48, delivered: 0 },
    { outage: '3 days', late: 72 * 3_600_000, interval: 168, delivered: 0 }
  ])('delivers $delivered reminders after $outage', async ({ late, interval, delivered }) => {
    const [first, second] = await upcomingTimers({ reminderInterval: interval })
    const afterOutage = second.targetDate + late
    await deliverAt(first, afterOutage)
    await deliverAt(second, afterOutage)

    const system = ctxFor(account(systemAccountUuid, AccountRole.Owner))
    const [request] = await current().findAll(system, actionRequest.class.ActionRequest, {})
    expect(request).toMatchObject({
      reminderAttempts: 2,
      lastReminderAttemptOn: second.targetDate,
      nextReminderOn: null
    })
    expect((await inbox()).filter(({ _id }) => _id.startsWith('actionRequestReminderInbox:'))).toHaveLength(delivered)
  })

  async function followUpTimers (): Promise<ActionRequestReminderMessage[]> {
    const [first] = await upcomingTimers()
    const actor = ctxFor(account(requesterAccount, AccountRole.User))
    const edit = new TxFactory(social(requesterAccount))
    sendTimers.mockClear()
    await current().tx(actor, [
      edit.createTxUpdateDoc(actionRequest.class.ActionRequest, projectId, first.requestId, {
        reminderRequestedOn: Date.now()
      })
    ])
    await drain(actor)
    return sendTimers.mock.calls.flatMap(([, , messages]) =>
      messages.flatMap(({ data }) => (data === undefined ? [] : [data]))
    )
  }

  it('delivers Follow up now after a 10-minute delay', async () => {
    const [manual] = await followUpTimers()
    await deliverAt(manual, manual.targetDate + 10 * 60_000)

    const reminders = (await inbox()).filter(({ _id }) => _id.startsWith('actionRequestReminderInbox:'))
    expect(reminders.map(({ _id }) => _id)).toEqual([`actionRequestReminderInbox:${manual.id}`])
  })

  it.each([
    { kind: 'scheduled', delay: 0, delivered: 1 },
    { kind: 'expired', delay: 31 * 60_000, delivered: 0 },
    { kind: 'Follow up now', delay: 31 * 60_000, delivered: 1 }
  ])('persists $kind once through REST after a lost response', async ({ kind, delay, delivered }) => {
    const [message] = kind === 'Follow up now' ? await followUpTimers() : await upcomingTimers()
    const actor = { ...systemAccount, primarySocialId: core.account.System }
    const p = current()
    const results: Array<{ status: number, tx: TxApplyIf }> = []
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input))
      const route = url.pathname.split('/')[3]
      switch (route) {
        case 'account':
          return Response.json(actor)
        case 'load-model':
          return Response.json(buildModel().getTxes())
        case 'find-all': {
          const cls = url.searchParams.get('class') as Ref<Class<Doc>>
          const query = JSON.parse(url.searchParams.get('query') ?? '{}') as DocumentQuery<Doc>
          const options = JSON.parse(url.searchParams.get('options') ?? '{}') as FindOptions<Doc>
          return Response.json(await p.findAll(ctxFor(actor), cls, query, options))
        }
        case 'tx': {
          const tx = JSON.parse(String(init?.body)) as TxApplyIf
          const ctx = ctxFor(actor)
          try {
            await p.tx(ctx, [tx])
          } catch (err) {
            if (!(err instanceof PlatformError) || err.status.code !== platform.status.BadRequest) throw err
            results.push({ status: 400, tx })
            return Response.json(
              { message: 'Invalid tx', error: err.status },
              { status: 400, statusText: 'Bad Request' }
            )
          }
          results.push({ status: 502, tx })
          return new Response(null, { status: 502, statusText: 'Bad Gateway' })
        }
        default:
          throw new Error(`Unexpected REST route: ${route}`)
      }
    })
    const clock = jest.spyOn(Date, 'now').mockReturnValue(message.targetDate + delay)
    try {
      const client = await createRestTxOperations('http://workspace.test', p.context.workspace.uuid, 'test')
      const deliver = async (): Promise<void> => {
        await deliverActionRequestReminder(client, message, async () => {})
      }
      await expect(deliver()).rejects.toBeInstanceOf(PlatformError)
      expect(results).toHaveLength(3)
      expect(
        results.map(({ status, tx }) => ({
          status,
          modifiedBy: tx.modifiedBy,
          childAuthors: tx.txes.map(({ modifiedBy }) => modifiedBy)
        }))
      ).toEqual(
        Array(3).fill({
          status: 502,
          modifiedBy: core.account.System,
          childAuthors: expect.arrayContaining([core.account.System])
        })
      )
      await deliver()
      expect(results).toHaveLength(3)
      const [request] = await p.findAll(ctxFor(actor), actionRequest.class.ActionRequest, { _id: message.requestId })
      expect(request).toMatchObject({ reminderAttempts: 1, lastReminderAttemptOn: message.targetDate })
      expect(request.remindersSent ?? 0).toBe(delivered)
      const reminders = (await inbox()).filter(({ _id }) => _id.startsWith('actionRequestReminderInbox:'))
      expect(reminders.map(({ _id }) => _id)).toEqual(
        delivered === 1 ? [`actionRequestReminderInbox:${message.id}`] : []
      )
    } finally {
      clock.mockRestore()
      fetch.mockRestore()
    }
  })

  it('recovers the manual follow-up when a later timer reaches a second worker first', async () => {
    const [manual, automatic] = await followUpTimers()
    const at = automatic.targetDate + 10 * 60_000
    const clock = jest.spyOn(Date, 'now').mockReturnValue(at)
    try {
      await Promise.all(
        [automatic, manual].map(async (message) => {
          await deliverActionRequestReminder(
            operationsFor(account(systemAccountUuid, AccountRole.Owner)),
            message,
            async () => {}
          )
        })
      )
    } finally {
      clock.mockRestore()
    }
    await deliverAt(automatic, at)
    const reminders = (await inbox()).filter(({ _id }) => _id.startsWith('actionRequestReminderInbox:'))
    expect(reminders.map(({ _id }) => _id)).toEqual([`actionRequestReminderInbox:${manual.id}`])
  })

  it('retries the eligible slot when another worker records an earlier expired slot first', async () => {
    const [first, second] = await upcomingTimers()
    const system = account(systemAccountUuid, AccountRole.Owner)
    const clock = jest.spyOn(Date, 'now').mockReturnValue(second.targetDate)
    let heartbeats = 0
    try {
      await expect(
        deliverActionRequestReminder(operationsFor(system), second, async () => {
          if (++heartbeats === 3) {
            await deliverActionRequestReminder(operationsFor(system), first, async () => {})
          }
        })
      ).rejects.toThrow()
    } finally {
      clock.mockRestore()
    }
    await deliverAt(second)
    const reminders = (await inbox()).filter(({ _id }) => _id.startsWith('actionRequestReminderInbox:'))
    expect(reminders.map(({ _id }) => _id)).toEqual([`actionRequestReminderInbox:${second.id}`])
  })

  it('requests a retry if the event processor clock is 90 seconds behind', async () => {
    const [first] = await upcomingTimers()
    await expect(deliverAt(first, first.targetDate - 90_000)).rejects.toThrow()
    expect((await inbox()).filter(({ _id }) => _id.startsWith('actionRequestReminderInbox:'))).toHaveLength(0)
    await deliverAt(first)
    expect((await inbox()).filter(({ _id }) => _id.startsWith('actionRequestReminderInbox:'))).toHaveLength(1)
  })

  it('keeps the original time of the next slot after a missed reminder', async () => {
    const [first, second] = await upcomingTimers()
    expect(second).toBeDefined()
    await deliverAt(first, first.targetDate + 31 * 60_000)
    expect((await inbox()).filter(({ _id }) => _id.startsWith('actionRequestReminderInbox:'))).toHaveLength(0)
    await deliverAt(second)

    const reminders = (await inbox()).filter(({ _id }) => _id.startsWith('actionRequestReminderInbox:'))
    expect(reminders.map(({ _id }) => _id)).toEqual([`actionRequestReminderInbox:${second.id}`])
  })

  it.each([requesterAccount, assigneeAccount])('never delivers after project member %s leaves', async (leaver) => {
    const [first, second] = await upcomingTimers()
    expect(second).toBeDefined()
    const system = ctxFor(account(systemAccountUuid, AccountRole.Owner))
    const factory = new TxFactory(core.account.System)
    const members = [requesterAccount, assigneeAccount, guestAccount]
    for (const updatedMembers of [members.filter((member) => member !== leaver), members]) {
      await current().tx(system, [
        factory.createTxUpdateDoc(tracker.class.Project, core.space.Space, projectId, { members: updatedMembers })
      ])
      await drain(system)
      await deliverAt(updatedMembers === members ? second : first)
    }

    const [request] = await current().findAll(system, actionRequest.class.ActionRequest, {})
    expect(request).toMatchObject({
      status: ActionRequestStatus.Cancelled,
      cancelReason: 'noAccess',
      nextReminderOn: null
    })
    expect((await inbox()).filter(({ _id }) => _id.startsWith('actionRequestReminderInbox:'))).toHaveLength(0)
  })

  it.each([ActionRequestStatus.Completed, ActionRequestStatus.Cancelled])(
    'suppresses an already queued reminder after the request is %s',
    async (status) => {
      const [first] = await upcomingTimers()
      expect(first).toBeDefined()
      const actor = ctxFor(account(requesterAccount, AccountRole.User))
      const edit = new TxFactory(social(requesterAccount))
      await current().tx(actor, [
        edit.createTxUpdateDoc(actionRequest.class.ActionRequest, projectId, first.requestId, { status })
      ])
      await drain(actor)
      await deliverAt(first)

      expect((await inbox()).filter(({ _id }) => _id.startsWith('actionRequestReminderInbox:'))).toHaveLength(0)
    }
  )

  it('suppresses queued reminders when the module is disabled and after it is enabled again', async () => {
    const [first, second] = await upcomingTimers()
    expect(second).toBeDefined()
    const owner = ctxFor(account(requesterAccount, AccountRole.Owner))
    const configId = `plugin-configuration-${actionRequestId}` as Ref<PluginConfiguration>
    const factory = new TxFactory(social(requesterAccount))
    for (const enabled of [false, true]) {
      const message = enabled ? second : first
      await current().tx(owner, [
        factory.createTxUpdateDoc(
          core.class.PluginConfiguration,
          core.space.Model,
          configId,
          { enabled },
          undefined,
          message.targetDate
        )
      ])
      await drain(owner)
      expect(current().context.modelDb.findObject(configId)).toMatchObject({ enabled })
      await deliverAt(message)
    }
    expect((await inbox()).filter(({ _id }) => _id.startsWith('actionRequestReminderInbox:'))).toHaveLength(0)
  })

  it('keeps old reminders disabled after a due-date edit following a module toggle', async () => {
    const [first] = await upcomingTimers()
    const owner = ctxFor(account(requesterAccount, AccountRole.Owner))
    const factory = new TxFactory(social(requesterAccount))
    const configId = `plugin-configuration-${actionRequestId}` as Ref<PluginConfiguration>
    for (const enabled of [false, true]) {
      await current().tx(owner, [
        factory.createTxUpdateDoc(
          core.class.PluginConfiguration,
          core.space.Model,
          configId,
          { enabled },
          undefined,
          first.targetDate + Number(enabled)
        )
      ])
      await drain(owner)
    }
    await current().tx(owner, [
      factory.createTxUpdateDoc(actionRequest.class.ActionRequest, projectId, first.requestId, {
        dueDate: first.targetDate + 3_600_000
      })
    ])
    await drain(owner)
    const [updated] = await current().findAll(owner, actionRequest.class.ActionRequest, { _id: first.requestId })
    expect(updated).toMatchObject({ reminderEnabled: false, nextReminderOn: null })

    await current().tx(owner, [
      factory.createTxUpdateDoc(actionRequest.class.ActionRequest, projectId, first.requestId, {
        reminderEnabled: true
      })
    ])
    await drain(owner)
    const [enabled] = await current().findAll(owner, actionRequest.class.ActionRequest, { _id: first.requestId })
    expect(enabled).toMatchObject({ reminderEnabled: true, nextReminderOn: first.targetDate + 3_600_000 })
  })

  it('notifies an offline project member without withdrawing the request', async () => {
    roles.delete(assigneeAccount)
    const actor = ctxFor(account(requesterAccount, AccountRole.User))

    await current().tx(actor, [createRequest(assignee)])
    await drain(actor)

    const notifications = await inbox()
    expect(notifications).toHaveLength(1)
    expect(notifications[0]).toMatchObject({
      user: assigneeAccount,
      types: [actionRequest.ids.ResponseRequested],
      message: actionRequest.string.ResponseRequested
    })
    const requests = await current().findAll(
      ctxFor(account(systemAccountUuid, AccountRole.Owner)),
      actionRequest.class.ActionRequest,
      {}
    )
    expect(requests[0]).toMatchObject({ status: ActionRequestStatus.Pending })
  })

  it('withdraws an open request when the recipient loses project membership', async () => {
    const actor = ctxFor(account(requesterAccount, AccountRole.User))
    await current().tx(actor, [createRequest(assignee)])
    await drain(actor)
    const system = ctxFor(account(systemAccountUuid, AccountRole.Owner))

    await current().tx(system, [
      new TxFactory(core.account.System).createTxUpdateDoc(tracker.class.Project, core.space.Space, projectId, {
        members: [requesterAccount, guestAccount]
      })
    ])
    await drain(system)

    const requests = await current().findAll(system, actionRequest.class.ActionRequest, {})
    expect(requests[0]).toMatchObject({
      status: ActionRequestStatus.Cancelled,
      cancelReason: 'noAccess',
      resolvedOn: expect.any(Number)
    })
  })

  it('notifies the requester exactly once when the recipient answers in the thread', async () => {
    const actor = ctxFor(account(requesterAccount, AccountRole.User))
    await current().tx(actor, [createRequest(assignee)])
    await drain(actor)

    const responder = ctxFor(account(assigneeAccount, AccountRole.User))
    const factory = new TxFactory(social(assigneeAccount))
    const reply = factory.createTxCreateDoc(
      chunter.class.ThreadMessage,
      projectId,
      cast<Data<ThreadMessage>>({
        message: '<p>Done</p>',
        attachedTo: commentId,
        attachedToClass: chunter.class.ChatMessage,
        collection: 'replies',
        objectId: issueId,
        objectClass: tracker.class.Issue,
        attachments: 0
      })
    )
    await current().tx(responder, [
      factory.createTxCollectionCUD(chunter.class.ChatMessage, commentId, projectId, 'replies', reply)
    ])
    await drain(responder)

    const answered = (await inbox()).filter(
      (entry) => entry.user === requesterAccount && entry.types?.includes(actionRequest.ids.ResponseGiven) === true
    )
    expect(answered).toHaveLength(1)
    expect(answered[0]).toMatchObject({ objectId: issueId, message: actionRequest.string.ResponseGiven })
    const requests = await current().findAll(
      ctxFor(account(systemAccountUuid, AccountRole.Owner)),
      actionRequest.class.ActionRequest,
      { _id: 'action-request-test:request' as Ref<ActionRequest> }
    )
    expect(requests[0]).toMatchObject({ status: ActionRequestStatus.Responded })
  })

  it('cancels the request and keeps a reply out of the former requester’s inbox after membership removal', async () => {
    const actor = ctxFor(account(requesterAccount, AccountRole.User))
    await current().tx(actor, [createRequest(assignee)])
    await drain(actor)

    const system = ctxFor(account(systemAccountUuid, AccountRole.Owner))
    const admin = new TxFactory(core.account.System)
    await current().tx(system, [
      admin.createTxUpdateDoc(tracker.class.Project, core.space.Space, projectId, {
        members: [assigneeAccount, guestAccount]
      }),
      admin.createTxUpdateDoc(tracker.class.Issue, projectId, issueId, { title: 'Title after membership removal' })
    ])
    await drain(system)

    const responder = ctxFor(account(assigneeAccount, AccountRole.User))
    const factory = new TxFactory(social(assigneeAccount))
    const reply = factory.createTxCreateDoc(
      chunter.class.ThreadMessage,
      projectId,
      cast<Data<ThreadMessage>>({
        message: '<p>Done</p>',
        attachedTo: commentId,
        attachedToClass: chunter.class.ChatMessage,
        collection: 'replies',
        objectId: issueId,
        objectClass: tracker.class.Issue,
        attachments: 0
      })
    )
    await current().tx(responder, [
      factory.createTxCollectionCUD(chunter.class.ChatMessage, commentId, projectId, 'replies', reply)
    ])
    await drain(responder)

    const answered = (await inbox()).filter(
      (entry) => entry.user === requesterAccount && entry.types?.includes(actionRequest.ids.ResponseGiven) === true
    )
    expect(answered).toHaveLength(0)
    const requests = await current().findAll(
      ctxFor(account(systemAccountUuid, AccountRole.Owner)),
      actionRequest.class.ActionRequest,
      { _id: 'action-request-test:request' as Ref<ActionRequest> }
    )
    expect(requests[0]).toMatchObject({ status: ActionRequestStatus.Cancelled, cancelReason: 'noAccess' })
  })

  it('does not notify a guest without project access', async () => {
    const actor = ctxFor(account(requesterAccount, AccountRole.User))
    const system = ctxFor(account(systemAccountUuid, AccountRole.Owner))
    await current().tx(system, [
      new TxFactory(core.account.System).createTxUpdateDoc(tracker.class.Project, core.space.Space, projectId, {
        members: [requesterAccount, assigneeAccount]
      })
    ])
    await expect(
      current().tx(actor, [createRequest(guest, 'action-request-test:guest-request')])
    ).rejects.toMatchObject({ status: { code: platform.status.Forbidden } })
    expect(await inbox()).toHaveLength(0)
    expect(await current().findAll(system, actionRequest.class.ActionRequest, {})).toHaveLength(0)
  })
})
