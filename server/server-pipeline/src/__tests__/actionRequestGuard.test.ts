// SPDX-License-Identifier: EPL-2.0

import actionRequest, { ActionRequestStatus, type ActionRequest } from '@hcengineering/action-request'
import chunter, { type ChatMessage } from '@hcengineering/chunter'
import contact, { type Employee, type Person } from '@hcengineering/contact'
import core, {
  AccountRole,
  ClassifierKind,
  Hierarchy,
  MeasureMetricsContext,
  ModelDb,
  matchQuery,
  systemAccount,
  toFindResult,
  TxFactory,
  TxProcessor,
  type Account,
  type AccountUuid,
  type Class,
  type Data,
  type Doc,
  type DocumentQuery,
  type FindResult,
  type MeasureContext,
  type PersonId,
  type Ref,
  type SessionData,
  type Space,
  type Tx,
  type TxCUD,
  type TxCreateDoc,
  type TxUpdateDoc,
  type WorkspaceUuid
} from '@hcengineering/core'
import {
  ApplyTxMiddleware,
  ConfigurationMiddleware,
  ContextNameMiddleware,
  FindSecurityMiddleware,
  GuestPermissionsMiddleware,
  IdentityMiddleware,
  LookupMiddleware,
  MarkDerivedEntryMiddleware,
  ModifiedMiddleware,
  NormalizeTxMiddleware,
  PluginConfigurationMiddleware,
  PrivateMiddleware,
  RankMiddleware,
  SpacePermissionsMiddleware,
  SpaceSecurityMiddleware,
  TriggersMiddleware,
  TxValidatorMiddleware,
  aiBotAccountEmail
} from '@hcengineering/middleware'
import platform from '@hcengineering/platform'
import buildModel from '@hcengineering/model-all'
import serverCore, {
  BaseMiddleware,
  createPipeline,
  type Middleware,
  type Pipeline,
  type PipelineContext,
  type TxMiddlewareResult,
  type TxValidator
} from '@hcengineering/server-core'
import lead, { type Lead } from '@hcengineering/lead'
import tracker, { type Issue } from '@hcengineering/tracker'
import { registerServerPlugins } from '../serverPlugins'

const mockGetWorkspaceMembers = jest.fn()
jest.mock('@hcengineering/account-client', () => ({
  getClient: jest.fn(() => ({ getWorkspaceMembers: mockGetWorkspaceMembers }))
}))
jest.mock('@hcengineering/server-token', () => ({ generateToken: jest.fn(() => 'test-token') }))

const requester = 'requester' as Ref<Person>
const assignee = 'assignee' as Ref<Person>
const other = 'other' as Ref<Person>
const requesterAccount = 'requester-account' as AccountUuid
const assigneeAccount = 'assignee-account' as AccountUuid
const otherAccount = 'other-account' as AccountUuid
const requesterSocial = 'requester-social' as PersonId
const assigneeSocial = 'assignee-social' as PersonId
const otherSocial = 'other-social' as PersonId
const project = 'project' as Ref<Space>
const foreignProject = 'foreign-project' as Ref<Space>
const issueId = 'issue' as Ref<Issue>
const foreignIssueId = 'foreign-issue' as Ref<Issue>
const commentId = 'comment' as Ref<ChatMessage>

class StorageMiddleware extends BaseMiddleware {
  readonly requests = new Map<Ref<ActionRequest>, ActionRequest>()
  readonly storedTxes: Tx[] = []

  constructor (
    context: PipelineContext,
    readonly fixtures: Map<string, Doc[]>
  ) {
    super(context)
  }

  override async findAll<T extends Doc> (
    ctx: MeasureContext<SessionData>,
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>
  ): Promise<FindResult<T>> {
    const docs =
      _class === core.class.Doc
        ? [...this.requests.values(), ...[...this.fixtures.values()].flat()]
        : _class === actionRequest.class.ActionRequest
          ? [...this.requests.values()]
          : (this.fixtures.get(_class) ?? [])
    return toFindResult(matchQuery(docs, query, _class, this.context.hierarchy) as T[])
  }

  override async groupBy<T, P extends Doc> (
    _ctx: MeasureContext<SessionData>,
    _domain: string,
    field: string,
    _query?: DocumentQuery<P>
  ): Promise<Map<T, number>> {
    const result = new Map<T, number>()
    for (const request of this.requests.values()) {
      const value = Reflect.get(request, field) as T
      result.set(value, (result.get(value) ?? 0) + 1)
    }
    return result
  }

  override async tx (ctx: MeasureContext<SessionData>, txes: Tx[]): Promise<TxMiddlewareResult> {
    for (const tx of txes) {
      if (!TxProcessor.isExtendsCUD(tx._class)) continue
      const cud = tx as TxCUD<Doc>
      this.storedTxes.push(tx)
      ctx.contextData.broadcast.txes.push(tx)
      if (!this.context.hierarchy.isDerived(cud.objectClass, actionRequest.class.ActionRequest)) continue
      if (tx._class === core.class.TxCreateDoc) {
        const create = tx as TxCreateDoc<ActionRequest>
        this.requests.set(create.objectId, TxProcessor.createDoc2Doc(create))
      } else if (tx._class === core.class.TxUpdateDoc) {
        const update = tx as TxUpdateDoc<ActionRequest>
        const request = this.requests.get(update.objectId)
        if (request !== undefined) {
          const updated = { ...request }
          TxProcessor.updateDoc2Doc(updated, update)
          this.requests.set(update.objectId, updated)
        }
      } else if (tx._class === core.class.TxRemoveDoc) {
        this.requests.delete(cud.objectId as Ref<ActionRequest>)
      }
    }
    return {}
  }
}

interface Harness {
  pipeline: Pipeline
  context: PipelineContext
  modelHierarchy: Hierarchy
  storage: StorageMiddleware
  ctxFor: (account: Account) => MeasureContext<SessionData>
  seedRequest: (id?: string, overrides?: Partial<ActionRequest>) => ActionRequest
}

function accountFor (uuid: AccountUuid, socialId: PersonId, role = AccountRole.User): Account {
  return { uuid, role, primarySocialId: socialId, socialIds: [socialId], fullSocialIds: [] }
}

function createRequestTx (
  modifiedBy: PersonId,
  id = 'request',
  overrides: Partial<Data<ActionRequest>> = {},
  attachedTo: Ref<Issue> = issueId,
  objectSpace: Ref<Space> = project
): TxCreateDoc<ActionRequest> {
  const factory = new TxFactory(modifiedBy)
  const created = factory.createTxCreateDoc(
    actionRequest.class.ActionRequest,
    objectSpace,
    {
      kind: 'response',
      requester,
      assignee,
      status: ActionRequestStatus.Pending,
      message: commentId,
      viaMention: false,
      attachedTo,
      attachedToClass: actionRequest.mixin.ActionRequestTarget,
      collection: 'actionRequests',
      ...overrides
    },
    id as Ref<ActionRequest>
  )
  const attributes: Partial<Data<ActionRequest>> = created.attributes
  delete attributes.attachedTo
  delete attributes.attachedToClass
  delete attributes.collection
  return factory.createTxCollectionCUD(
    actionRequest.mixin.ActionRequestTarget,
    attachedTo,
    objectSpace,
    'actionRequests',
    created
  ) as TxCreateDoc<ActionRequest>
}

async function setup (withTriggers = false, actionRequestsEnabled = true): Promise<Harness> {
  registerServerPlugins()
  mockGetWorkspaceMembers.mockReset()
  const modelTxes = buildModel().getTxes()
  const modelHierarchy = new Hierarchy()
  for (const tx of modelTxes) modelHierarchy.tx(tx)
  const hierarchy = new Hierarchy()
  jest
    .spyOn(hierarchy, 'isDerived')
    .mockImplementation(
      (actual, parent) =>
        actual === parent ||
        parent === core.class.Doc ||
        (parent === core.class.Tx && actual.startsWith(core.class.Tx)) ||
        (actual === tracker.class.Project && parent === core.class.Space)
    )
  jest.spyOn(hierarchy, 'hasClass').mockReturnValue(true)
  jest.spyOn(hierarchy, 'getAncestors').mockImplementation((_class) => modelHierarchy.getAncestors(_class))
  jest.spyOn(hierarchy, 'getDomain').mockReturnValue('test' as ReturnType<Hierarchy['getDomain']>)
  jest.spyOn(hierarchy, 'findDomain').mockImplementation((_class) => modelHierarchy.findDomain(_class))
  jest
    .spyOn(hierarchy, 'getBaseClass')
    .mockImplementation((_class) => (_class === actionRequest.mixin.ActionRequestTarget ? tracker.class.Issue : _class))
  jest
    .spyOn(hierarchy, 'findClass')
    .mockImplementation((_class) => ({ domain: 'test' }) as unknown as ReturnType<Hierarchy['findClass']>)
  jest
    .spyOn(hierarchy, 'getClass')
    .mockImplementation((_class) => ({ domain: 'test' }) as unknown as ReturnType<Hierarchy['getClass']>)
  jest
    .spyOn(hierarchy, 'findAttribute')
    .mockImplementation((_class, name) =>
      withTriggers && _class === actionRequest.mixin.ActionRequestTarget && name === 'openActionRequests'
        ? ({} as unknown as never)
        : undefined
    )
  jest.spyOn(hierarchy, 'classHierarchyMixin').mockImplementation((actual, parent) =>
    actual === actionRequest.class.ActionRequest && parent === core.mixin.TxAccessLevel
      ? ({
          createAccessLevel: AccountRole.Guest,
          updateAccessLevel: AccountRole.Guest
        } as unknown as Doc)
      : undefined
  )
  const context: PipelineContext = {
    hierarchy,
    modelDb: new ModelDb(hierarchy),
    workspace: { uuid: 'workspace' as WorkspaceUuid, url: 'workspace' },
    branding: null,
    contextVars: {}
  }
  const validators = modelTxes
    .filter(
      (tx): tx is TxCreateDoc<TxValidator> =>
        tx._class === core.class.TxCreateDoc && (tx as TxCreateDoc<Doc>).objectClass === serverCore.class.TxValidator
    )
    .map((tx) => TxProcessor.createDoc2Doc(tx))
  jest.spyOn(context.modelDb, 'findAllSync').mockImplementation((clazz) => {
    if (clazz === serverCore.class.TxValidator) return toFindResult<Doc>(validators)
    if (clazz === core.class.PluginConfiguration) {
      return toFindResult([{ enabled: actionRequestsEnabled }] as unknown as Doc[])
    }
    return toFindResult<Doc>([])
  })
  if (withTriggers) {
    context.storageAdapter = Object.create(null)
    context.lowLevelStorage = Object.create(null)
  }
  const issue = { _id: issueId, _class: tracker.class.Issue, space: project, title: 'Issue' } as unknown as Issue
  const foreignIssue = {
    _id: foreignIssueId,
    _class: tracker.class.Issue,
    space: foreignProject,
    title: 'Foreign issue'
  } as unknown as Issue
  const space = {
    _id: project,
    _class: tracker.class.Project,
    space: core.space.Space,
    private: true,
    members: [requesterAccount, assigneeAccount, otherAccount]
  } as unknown as Space
  const foreignSpace = {
    _id: foreignProject,
    _class: tracker.class.Project,
    space: core.space.Space,
    private: true,
    members: [otherAccount]
  } as unknown as Space
  const comment = {
    _id: commentId,
    _class: chunter.class.ChatMessage,
    space: project,
    attachedTo: issueId,
    attachedToClass: tracker.class.Issue,
    collection: 'comments'
  } as unknown as ChatMessage
  const persons = [
    { _id: requester, _class: contact.class.Person, personUuid: requesterAccount },
    { _id: assignee, _class: contact.class.Person, personUuid: assigneeAccount },
    { _id: other, _class: contact.class.Person, personUuid: otherAccount }
  ] as unknown as Person[]
  const employees = persons.map((person) => ({
    ...person,
    _class: contact.mixin.Employee,
    role: 'USER',
    active: true
  })) as Employee[]
  const fixtures = new Map<string, Doc[]>([
    [tracker.class.Issue, [issue, foreignIssue]],
    [core.class.Space, [space, foreignSpace]],
    [chunter.class.ChatMessage, [comment]],
    [contact.class.Person, persons],
    [contact.mixin.Employee, employees]
  ])
  if (withTriggers) fixtures.set(actionRequest.mixin.ActionRequestTarget, [issue])
  const storage = new StorageMiddleware(context, fixtures)
  context.lowLevelStorage = {
    rawFindAll: async (_domain: string, query: { _id?: unknown }): Promise<Doc[]> => {
      const docs = [...storage.requests.values(), ...[...storage.fixtures.values()].flat()]
      return docs.filter((doc) => doc._id === query._id)
    }
  } as unknown as PipelineContext['lowLevelStorage']
  const socialStringsToUsers = new Map([
    [requesterSocial, { accontUuid: requesterAccount, role: AccountRole.User }],
    [assigneeSocial, { accontUuid: assigneeAccount, role: AccountRole.User }],
    [otherSocial, { accontUuid: otherAccount, role: AccountRole.User }]
  ])
  const ctxFor = (account: Account): MeasureContext<SessionData> => {
    const ctx = new MeasureMetricsContext('test', {}) as MeasureContext<SessionData>
    ctx.contextData = {
      account,
      broadcast: { txes: [], targets: {}, queue: [], sessions: {} },
      contextCache: new Map(),
      removedMap: new Map(),
      service: 'test',
      sessionId: 'test',
      workspace: context.workspace,
      socialStringsToUsers
    }
    return ctx
  }
  const middleware = async (): Promise<Middleware> => storage
  const pipeline = await createPipeline(
    ctxFor(accountFor(requesterAccount, requesterSocial)),
    [
      async (ctx, context, next) => await LookupMiddleware.create(ctx, context, next),
      async (ctx, context, next) => await NormalizeTxMiddleware.create(ctx, context, next),
      async (ctx, context, next) => await IdentityMiddleware.create(ctx, context, next),
      async (ctx, context, next) => await ModifiedMiddleware.create(ctx, context, next),
      async (ctx, context, next) => await RankMiddleware.create(ctx, context, next),
      async (ctx, context, next) => await FindSecurityMiddleware.create(ctx, context, next),
      async (ctx, context, next) => await PluginConfigurationMiddleware.create(ctx, context, next),
      async (ctx, context, next) => await PrivateMiddleware.create(ctx, context, next),
      async (ctx, context, next) => await SpaceSecurityMiddleware.create(false, ctx, context, next),
      async (ctx, context, next) => await SpacePermissionsMiddleware.create(ctx, context, next),
      async (ctx, context, next) => await GuestPermissionsMiddleware.create(ctx, context, next),
      async (ctx, context, next) => await ConfigurationMiddleware.create(ctx, context, next),
      async (ctx, context, next) => await ContextNameMiddleware.create(ctx, context, next),
      async (ctx, context, next) => await TxValidatorMiddleware.create(ctx, context, next),
      async (ctx, context, next) => await MarkDerivedEntryMiddleware.create(ctx, context, next),
      async (ctx, context, next) => await ApplyTxMiddleware.create(ctx, context, next),
      async (ctx, context, next) => await TxValidatorMiddleware.createDerived(ctx, context, next),
      ...(withTriggers
        ? [
            async (ctx: MeasureContext, context: PipelineContext, next?: Middleware) =>
              await TriggersMiddleware.create(ctx, context, next)
          ]
        : []),
      middleware
    ],
    context
  )

  return {
    pipeline,
    context,
    modelHierarchy,
    storage,
    ctxFor,
    seedRequest: (id = 'request', overrides = {}) => {
      const request = {
        ...TxProcessor.createDoc2Doc(createRequestTx(requesterSocial, id)),
        ...overrides
      }
      storage.requests.set(request._id, request)
      return request
    }
  }
}

function updateRequest (
  id: Ref<ActionRequest>,
  modifiedBy: PersonId,
  operations: TxUpdateDoc<ActionRequest>['operations'],
  objectSpace: Ref<Space> = project
): TxUpdateDoc<ActionRequest> {
  return new TxFactory(modifiedBy).createTxUpdateDoc(actionRequest.class.ActionRequest, objectSpace, id, operations)
}

async function expectForbidden (result: Promise<unknown>, code: string = platform.status.Forbidden): Promise<void> {
  await expect(result).rejects.toMatchObject({ status: { code } })
}

describe('ActionRequestGuardMiddleware pipeline', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('stores and broadcasts a valid create', async () => {
    const { pipeline, storage, ctxFor } = await setup()
    const ctx = ctxFor(accountFor(requesterAccount, requesterSocial))
    const tx = createRequestTx(requesterSocial)

    await pipeline.tx(ctx, [tx])

    expect(storage.requests.get(tx.objectId)).toMatchObject({
      requester,
      assignee,
      status: ActionRequestStatus.Pending
    })
    expect(storage.storedTxes).toMatchObject([{ ...tx, modifiedOn: expect.any(Number) }])
    expect(ctx.contextData.broadcast.txes).toMatchObject([{ ...tx, modifiedOn: expect.any(Number) }])
  })

  it('rejects request creation while the workspace feature is disabled', async () => {
    const { pipeline, storage, ctxFor } = await setup(false, false)
    const ctx = ctxFor(accountFor(requesterAccount, requesterSocial))
    const tx = createRequestTx(requesterSocial)

    await expectForbidden(pipeline.tx(ctx, [tx]))

    expect(storage.requests.size).toBe(0)
    expect(storage.storedTxes).toHaveLength(0)
  })

  it('shows requests only to accounts that can read their project', async () => {
    const { pipeline, ctxFor, seedRequest } = await setup()
    const request = seedRequest('visible-request')
    const foreignRequest = seedRequest('foreign-request', { space: foreignProject, attachedTo: foreignIssueId })

    const recipientRequests = await pipeline.findAll(
      ctxFor(accountFor(assigneeAccount, assigneeSocial)),
      actionRequest.class.ActionRequest,
      { _id: request._id }
    )
    const outsiderRequests = await pipeline.findAll(
      ctxFor(accountFor(requesterAccount, requesterSocial)),
      actionRequest.class.ActionRequest,
      { _id: foreignRequest._id }
    )
    const projectMemberRequests = await pipeline.findAll(
      ctxFor(accountFor(otherAccount, otherSocial)),
      actionRequest.class.ActionRequest,
      { _id: foreignRequest._id }
    )

    expect(recipientRequests).toHaveLength(1)
    expect(outsiderRequests).toHaveLength(0)
    expect(projectMemberRequests).toHaveLength(1)
  })

  it('allows a guest to create a valid request', async () => {
    const { pipeline, storage, ctxFor } = await setup()
    const tx = createRequestTx(requesterSocial, 'guest-request')

    await pipeline.tx(ctxFor(accountFor(requesterAccount, requesterSocial, AccountRole.Guest)), [tx])

    expect(storage.requests.has(tx.objectId)).toBe(true)
  })

  it('rejects a requester other than the acting account', async () => {
    const { pipeline, storage, ctxFor } = await setup()
    const tx = createRequestTx(requesterSocial, 'request', { requester: other })

    await expectForbidden(pipeline.tx(ctxFor(accountFor(requesterAccount, requesterSocial)), [tx]))
    expect(storage.requests.size).toBe(0)
    expect(storage.storedTxes).toHaveLength(0)
  })

  it('rejects a creator without access to a private project', async () => {
    const { pipeline, storage, ctxFor } = await setup()
    const tx = createRequestTx(requesterSocial, 'request', {}, foreignIssueId, foreignProject)

    await expectForbidden(pipeline.tx(ctxFor(accountFor(requesterAccount, requesterSocial)), [tx]))
    expect(storage.requests.size).toBe(0)
  })

  it('rejects an assignee without access to a private project', async () => {
    const { pipeline, storage, ctxFor } = await setup()
    const tx = createRequestTx(
      otherSocial,
      'request',
      { requester: other, assignee: requester },
      foreignIssueId,
      foreignProject
    )

    await expectForbidden(pipeline.tx(ctxFor(accountFor(otherAccount, otherSocial)), [tx]))
    expect(storage.requests.size).toBe(0)
  })

  it('rejects a request whose space differs from its issue', async () => {
    const { pipeline, storage, ctxFor } = await setup()
    const tx = createRequestTx(requesterSocial, 'request', {}, foreignIssueId)

    await expectForbidden(pipeline.tx(ctxFor(accountFor(requesterAccount, requesterSocial)), [tx]))
    expect(storage.requests.size).toBe(0)
  })

  it.each([
    ['non-pending status', { status: ActionRequestStatus.Completed }],
    ['non-response kind', { kind: 'approval' }],
    ['response data', { response: commentId, respondedOn: 1 }],
    ['self-request', { assignee: requester }]
  ])('rejects an invalid initial state: %s', async (_name, overrides) => {
    const { pipeline, storage, ctxFor } = await setup()
    const tx = createRequestTx(requesterSocial, 'request', overrides as Partial<Data<ActionRequest>>)

    await expectForbidden(pipeline.tx(ctxFor(accountFor(requesterAccount, requesterSocial)), [tx]))
    expect(storage.requests.size).toBe(0)
  })

  it('rejects a source comment attached to another issue', async () => {
    const { pipeline, storage, ctxFor } = await setup()
    const foreignComment = {
      _id: 'foreign-comment',
      _class: chunter.class.ChatMessage,
      space: project,
      attachedTo: foreignIssueId
    } as unknown as ChatMessage
    storage.fixtures.get(chunter.class.ChatMessage)?.push(foreignComment)
    const tx = createRequestTx(requesterSocial, 'request', { message: foreignComment._id })

    await expectForbidden(pipeline.tx(ctxFor(accountFor(requesterAccount, requesterSocial)), [tx]))
    expect(storage.requests.size).toBe(0)
  })

  it.each([
    ['recipient responds', ActionRequestStatus.Pending, ActionRequestStatus.Responded, assigneeSocial, undefined, true],
    [
      'requester completes',
      ActionRequestStatus.Pending,
      ActionRequestStatus.Completed,
      requesterSocial,
      undefined,
      true
    ],
    [
      'requester cancels a response',
      ActionRequestStatus.Responded,
      ActionRequestStatus.Cancelled,
      requesterSocial,
      undefined,
      true
    ],
    [
      'requester reopens completed',
      ActionRequestStatus.Completed,
      ActionRequestStatus.Pending,
      requesterSocial,
      undefined,
      true
    ],
    [
      'requester reopens manual cancellation',
      ActionRequestStatus.Cancelled,
      ActionRequestStatus.Pending,
      requesterSocial,
      'manual',
      true
    ],
    [
      'requester cannot respond',
      ActionRequestStatus.Pending,
      ActionRequestStatus.Responded,
      requesterSocial,
      undefined,
      false
    ],
    [
      'recipient cannot complete',
      ActionRequestStatus.Pending,
      ActionRequestStatus.Completed,
      assigneeSocial,
      undefined,
      false
    ],
    [
      'third party cannot cancel',
      ActionRequestStatus.Pending,
      ActionRequestStatus.Cancelled,
      otherSocial,
      undefined,
      false
    ],
    [
      'system cancellation stays closed',
      ActionRequestStatus.Cancelled,
      ActionRequestStatus.Pending,
      requesterSocial,
      'noAccess',
      false
    ],
    [
      'closed states cannot replace each other',
      ActionRequestStatus.Completed,
      ActionRequestStatus.Cancelled,
      requesterSocial,
      undefined,
      false
    ]
  ])('status rule: %s', async (_name, from, to, modifiedBy, cancelReason, allowed) => {
    const { pipeline, storage, ctxFor, seedRequest } = await setup()
    const request = seedRequest('request', {
      status: from,
      cancelReason: cancelReason as ActionRequest['cancelReason']
    })
    const account =
      modifiedBy === requesterSocial ? requesterAccount : modifiedBy === assigneeSocial ? assigneeAccount : otherAccount
    const tx = updateRequest(request._id, modifiedBy, { status: to })

    if (allowed) {
      await pipeline.tx(ctxFor(accountFor(account, modifiedBy)), [tx])
      expect(storage.requests.get(request._id)?.status).toBe(to)
      expect(storage.storedTxes).toMatchObject([{ ...tx, modifiedOn: expect.any(Number) }])
    } else {
      await expectForbidden(pipeline.tx(ctxFor(accountFor(account, modifiedBy)), [tx]))
      expect(storage.requests.get(request._id)?.status).toBe(from)
      expect(storage.storedTxes).toHaveLength(0)
    }
  })

  it('allows a guest recipient to respond', async () => {
    const { pipeline, storage, ctxFor, seedRequest } = await setup()
    const request = seedRequest()
    const tx = updateRequest(request._id, assigneeSocial, { status: ActionRequestStatus.Responded })

    await pipeline.tx(ctxFor(accountFor(assigneeAccount, assigneeSocial, AccountRole.Guest)), [tx])

    expect(storage.requests.get(request._id)?.status).toBe(ActionRequestStatus.Responded)
  })

  it('allows only the requester to set and unset dueDate', async () => {
    const { pipeline, storage, ctxFor, seedRequest } = await setup()
    const request = seedRequest('request', { dueDate: 1 })
    const requesterCtx = ctxFor(accountFor(requesterAccount, requesterSocial))

    await pipeline.tx(requesterCtx, [updateRequest(request._id, requesterSocial, { dueDate: 2 })])
    await pipeline.tx(requesterCtx, [updateRequest(request._id, requesterSocial, { $unset: { dueDate: true } })])

    expect(storage.requests.get(request._id)?.dueDate).toBeUndefined()
    await expectForbidden(
      pipeline.tx(ctxFor(accountFor(assigneeAccount, assigneeSocial)), [
        updateRequest(request._id, assigneeSocial, { dueDate: 3 })
      ])
    )
    expect(storage.requests.get(request._id)?.dueDate).toBeUndefined()
  })

  it.each([
    ['requester', { requester: other }],
    ['assignee', { assignee: other }],
    ['attachedTo', { attachedTo: foreignIssueId }],
    ['space', { space: foreignProject }],
    ['message', { message: 'foreign-comment' }],
    ['viaMention', { viaMention: true }],
    ['resolvedOn', { resolvedOn: 1 }],
    ['operator update', { $inc: { dueDate: 1 } }]
  ])('rejects an immutable field update: %s', async (_name, operations) => {
    const { pipeline, storage, ctxFor, seedRequest } = await setup()
    const request = seedRequest()
    const before = { ...request }
    const tx = updateRequest(request._id, requesterSocial, operations as TxUpdateDoc<ActionRequest>['operations'])
    const ctx = ctxFor(accountFor(requesterAccount, requesterSocial))

    await expectForbidden(pipeline.tx(ctx, [tx]))

    expect(storage.requests.get(request._id)).toEqual(before)
    expect(storage.storedTxes).toHaveLength(0)
    expect(ctx.contextData.broadcast.txes).toHaveLength(0)
  })

  it('rejects an update with a forged objectSpace', async () => {
    const { pipeline, storage, ctxFor, seedRequest } = await setup()
    const request = seedRequest()
    const tx = updateRequest(request._id, requesterSocial, { status: ActionRequestStatus.Completed }, foreignProject)

    await expectForbidden(pipeline.tx(ctxFor(accountFor(requesterAccount, requesterSocial)), [tx]))
    expect(storage.requests.get(request._id)?.status).toBe(ActionRequestStatus.Pending)
  })

  it('rejects direct client removal', async () => {
    const { pipeline, storage, ctxFor, seedRequest } = await setup()
    const request = seedRequest()
    const tx = new TxFactory(requesterSocial).createTxRemoveDoc(request._class, request.space, request._id)

    await expectForbidden(pipeline.tx(ctxFor(accountFor(requesterAccount, requesterSocial)), [tx]))
    expect(storage.requests.has(request._id)).toBe(true)
  })

  it('validates create and update sequentially inside apply', async () => {
    const { pipeline, storage, ctxFor } = await setup()
    const create = createRequestTx(requesterSocial)
    const update = updateRequest(create.objectId, requesterSocial, { status: ActionRequestStatus.Completed })
    const apply = new TxFactory(requesterSocial).createTxApplyIf(
      core.space.Tx,
      undefined,
      [],
      [],
      [create, update],
      undefined
    )

    await pipeline.tx(ctxFor(accountFor(requesterAccount, requesterSocial)), [apply])

    expect(storage.requests.get(create.objectId)?.status).toBe(ActionRequestStatus.Completed)
    expect(storage.storedTxes).toMatchObject([
      { ...create, modifiedOn: expect.any(Number) },
      { ...update, modifiedOn: expect.any(Number) }
    ])
  })

  it('rejects the whole apply when create is followed by an illegal update', async () => {
    const { pipeline, storage, ctxFor } = await setup()
    const create = createRequestTx(requesterSocial)
    const update = updateRequest(create.objectId, requesterSocial, { assignee: other })
    const apply = new TxFactory(requesterSocial).createTxApplyIf(
      core.space.Tx,
      undefined,
      [],
      [],
      [create, update],
      undefined
    )
    const ctx = ctxFor(accountFor(requesterAccount, requesterSocial))

    await expectForbidden(pipeline.tx(ctx, [apply]))

    expect(storage.requests.size).toBe(0)
    expect(storage.storedTxes).toHaveLength(0)
    expect(ctx.contextData.broadcast.txes).toHaveLength(0)
  })

  it('rejects a client transaction marked as derived', async () => {
    const { pipeline, storage, ctxFor, seedRequest } = await setup()
    const request = seedRequest()
    const tx = {
      ...updateRequest(request._id, requesterSocial, { status: ActionRequestStatus.Completed }),
      space: core.space.DerivedTx
    }

    await expectForbidden(pipeline.tx(ctxFor(accountFor(requesterAccount, requesterSocial)), [tx]))
    expect(storage.requests.get(request._id)?.status).toBe(ActionRequestStatus.Pending)
    expect(storage.storedTxes).toHaveLength(0)
  })

  it('allows system transactions through the client entry point', async () => {
    const { pipeline, storage, ctxFor, seedRequest } = await setup()
    const request = seedRequest()
    const tx = new TxFactory(core.account.System, true).createTxUpdateDoc(request._class, request.space, request._id, {
      assignee: other,
      space: foreignProject
    })

    await pipeline.tx(ctxFor(systemAccount), [tx])

    expect(storage.requests.get(request._id)).toMatchObject({ assignee: other, space: foreignProject })
  })

  it('allows server-derived transactions after the guard entry point', async () => {
    const { context, storage, ctxFor, seedRequest } = await setup()
    const request = seedRequest()
    const tx = new TxFactory(core.account.System, true).createTxUpdateDoc(request._class, request.space, request._id, {
      assignee: other
    })

    await context.derived?.tx(ctxFor(systemAccount), [tx])

    expect(storage.requests.get(request._id)?.assignee).toBe(other)
  })

  it('serializes concurrent updates against the latest stored state', async () => {
    const { pipeline, storage, ctxFor, seedRequest } = await setup()
    const request = seedRequest()
    const first = updateRequest(request._id, requesterSocial, { status: ActionRequestStatus.Completed })
    const second = updateRequest(request._id, requesterSocial, { status: ActionRequestStatus.Cancelled })
    const ctx = ctxFor(accountFor(requesterAccount, requesterSocial))
    const originalWrite = storage.tx.bind(storage)
    const write = jest.spyOn(storage, 'tx')
    let releaseFirstWrite!: () => void
    let markFirstWriteStarted!: () => void
    const firstWriteStarted = new Promise<void>((resolve) => {
      markFirstWriteStarted = resolve
    })
    const firstWriteBlocked = new Promise<void>((resolve) => {
      releaseFirstWrite = resolve
    })
    let blockWrite = true
    write.mockImplementation(async (writeCtx, txes) => {
      if (blockWrite) {
        blockWrite = false
        markFirstWriteStarted()
        await firstWriteBlocked
      }
      return await originalWrite(writeCtx, txes)
    })

    const firstResult = pipeline.tx(ctx, [first])
    await firstWriteStarted
    const secondResult = pipeline.tx(ctx, [second])
    try {
      for (let index = 0; index < 20; index++) await new Promise<void>((resolve) => setImmediate(resolve))
      expect(write).toHaveBeenCalledTimes(1)
    } finally {
      releaseFirstWrite()
    }
    const results = await Promise.allSettled([firstResult, secondResult])

    expect(results).toMatchObject([
      { status: 'fulfilled' },
      {
        status: 'rejected',
        reason: expect.objectContaining({ message: expect.stringContaining(platform.status.Forbidden) })
      }
    ])
    expect(storage.requests.get(request._id)?.status).toBe(ActionRequestStatus.Completed)
    expect(storage.storedTxes).toHaveLength(1)
  })
})

describe('ActionRequest counter protection', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each(['openActionRequests', 'actionRequests'])('rejects a client TxMixin for %s', async (field) => {
    const { pipeline, storage, ctxFor } = await setup()
    const tx = new TxFactory(requesterSocial).createTxMixin(
      issueId,
      tracker.class.Issue,
      project,
      actionRequest.mixin.ActionRequestTarget,
      { [field]: 99 }
    )
    const ctx = ctxFor(accountFor(requesterAccount, requesterSocial))

    await expectForbidden(pipeline.tx(ctx, [tx]))

    expect(storage.storedTxes).toHaveLength(0)
    expect(ctx.contextData.broadcast.txes).toHaveLength(0)
  })

  it('rejects a direct issue update through the mixin path', async () => {
    const { pipeline, storage, ctxFor } = await setup()
    const tx = new TxFactory(requesterSocial).createTxUpdateDoc(tracker.class.Issue, project, issueId, {
      [`${actionRequest.mixin.ActionRequestTarget}.openActionRequests`]: 99
    })

    await expectForbidden(pipeline.tx(ctxFor(accountFor(requesterAccount, requesterSocial)), [tx]))

    expect(storage.storedTxes).toHaveLength(0)
  })

  it.each(['create', 'remove'])('rejects a foreign document %s in the reserved collection', async (operation) => {
    const { pipeline, storage, ctxFor } = await setup()
    const factory = new TxFactory(requesterSocial)
    const child =
      operation === 'create'
        ? factory.createTxCreateDoc(chunter.class.ChatMessage, project, {
            message: 'counter attack',
            attachedTo: issueId,
            attachedToClass: actionRequest.mixin.ActionRequestTarget,
            collection: 'actionRequests'
          })
        : factory.createTxRemoveDoc(chunter.class.ChatMessage, project, commentId)
    const tx = factory.createTxCollectionCUD(
      actionRequest.mixin.ActionRequestTarget,
      issueId,
      project,
      'actionRequests',
      child
    )
    const ctx = ctxFor(accountFor(requesterAccount, requesterSocial))

    await expectForbidden(pipeline.tx(ctx, [tx]))

    expect(storage.storedTxes).toHaveLength(0)
    expect(ctx.contextData.broadcast.txes).toHaveLength(0)
  })

  it('allows counter recomputation through the server-derived path', async () => {
    const { context, storage, ctxFor } = await setup()
    const tx = new TxFactory(core.account.System, true).createTxMixin(
      issueId,
      tracker.class.Issue,
      project,
      actionRequest.mixin.ActionRequestTarget,
      { openActionRequests: 2 }
    )

    await context.derived?.tx(ctxFor(systemAccount), [tx])

    expect(storage.storedTxes).toMatchObject([{ ...tx, modifiedOn: expect.any(Number) }])
  })
})

describe('ActionRequest actor identity', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each([requesterSocial, otherSocial])('rejects an aiBot transaction naming %s in modifiedBy', async (socialId) => {
    const { pipeline, storage, ctxFor } = await setup()
    const botSocial = 'ai-bot-social' as PersonId
    const account = {
      ...accountFor(otherAccount, botSocial),
      fullSocialIds: [{ value: aiBotAccountEmail } as unknown as Account['fullSocialIds'][number]]
    }
    const tx = createRequestTx(socialId, 'bot-request', {
      requester: socialId === requesterSocial ? requester : other
    })
    const ctx = ctxFor(account)

    await expectForbidden(pipeline.tx(ctx, [tx]))

    expect(storage.storedTxes).toHaveLength(0)
    expect(ctx.contextData.broadcast.txes).toHaveLength(0)
  })
})

describe('ActionRequest project membership access', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each([
    { visibility: 'public', private: false, role: AccountRole.User },
    { visibility: 'private', private: true, role: AccountRole.User },
    { visibility: 'public', private: false, role: AccountRole.Guest },
    { visibility: 'private', private: true, role: AccountRole.Guest }
  ])('allows an offline $role member in a $visibility project', async ({ private: isPrivate, role }) => {
    const { pipeline, storage, ctxFor } = await setup()
    const projectSpace = storage.fixtures
      .get(core.class.Space)
      ?.find((space) => space._id === project) as unknown as Space
    projectSpace.private = isPrivate
    const employee = storage.fixtures.get(contact.mixin.Employee)?.find((person) => person._id === assignee) as Employee
    employee.role = role as Employee['role']
    const ctx = ctxFor(accountFor(requesterAccount, requesterSocial))
    ctx.contextData.socialStringsToUsers.delete(assigneeSocial)
    const tx = createRequestTx(requesterSocial, `offline-${role}-${isPrivate}-request`)

    await pipeline.tx(ctx, [tx])

    expect(storage.requests.get(tx.objectId)).toMatchObject({ assignee, status: ActionRequestStatus.Pending })
    expect(mockGetWorkspaceMembers).not.toHaveBeenCalled()
  })

  it('rejects a non-member recipient in a public project', async () => {
    const { pipeline, storage, ctxFor } = await setup()
    const projectSpace = storage.fixtures
      .get(core.class.Space)
      ?.find((space) => space._id === project) as unknown as Space
    projectSpace.private = false
    projectSpace.members = [requesterAccount]
    const ctx = ctxFor(accountFor(requesterAccount, requesterSocial))

    await expectForbidden(pipeline.tx(ctx, [createRequestTx(requesterSocial, 'non-member-request')]))

    expect(storage.storedTxes).toHaveLength(0)
    expect(mockGetWorkspaceMembers).not.toHaveBeenCalled()
  })
})

describe('ActionRequest update access and errors', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each([requesterSocial, assigneeSocial])('rejects an update after %s loses project access', async (socialId) => {
    const { pipeline, storage, ctxFor, seedRequest } = await setup()
    const request = seedRequest()
    const account = socialId === requesterSocial ? requesterAccount : assigneeAccount
    const projectSpace = storage.fixtures
      .get(core.class.Space)
      ?.find((space) => space._id === project) as unknown as Space
    projectSpace.members = projectSpace.members.filter((member) => member !== account)
    const status = socialId === requesterSocial ? ActionRequestStatus.Completed : ActionRequestStatus.Responded
    const tx = updateRequest(request._id, socialId, { status })
    const ctx = ctxFor(accountFor(account, socialId))

    await expectForbidden(pipeline.tx(ctx, [tx]))

    expect(storage.requests.get(request._id)?.status).toBe(ActionRequestStatus.Pending)
    expect(storage.storedTxes).toHaveLength(0)
  })

  it.each([
    { status: ActionRequestStatus.Completed, cancelReason: undefined },
    { status: ActionRequestStatus.Cancelled, cancelReason: 'manual' as const }
  ])('rejects reopening a $status request whose recipient left the project', async (closed) => {
    const { pipeline, storage, ctxFor, seedRequest } = await setup()
    const request = seedRequest('request', closed)
    const projectSpace = storage.fixtures
      .get(core.class.Space)
      ?.find((space) => space._id === project) as unknown as Space
    projectSpace.members = projectSpace.members.filter((member) => member !== assigneeAccount)
    const tx = updateRequest(request._id, requesterSocial, { status: ActionRequestStatus.Pending })

    await expectForbidden(pipeline.tx(ctxFor(accountFor(requesterAccount, requesterSocial)), [tx]))

    expect(storage.requests.get(request._id)?.status).toBe(closed.status)
    expect(storage.storedTxes).toHaveLength(0)
  })

  it('lets the requester complete a request after its recipient left the project', async () => {
    const { pipeline, storage, ctxFor, seedRequest } = await setup()
    const request = seedRequest('request', { status: ActionRequestStatus.Responded })
    const projectSpace = storage.fixtures
      .get(core.class.Space)
      ?.find((space) => space._id === project) as unknown as Space
    projectSpace.members = projectSpace.members.filter((member) => member !== assigneeAccount)
    const tx = updateRequest(request._id, requesterSocial, { status: ActionRequestStatus.Completed })

    await pipeline.tx(ctxFor(accountFor(requesterAccount, requesterSocial)), [tx])

    expect(storage.requests.get(request._id)?.status).toBe(ActionRequestStatus.Completed)
  })

  it('rejects missing updates and conflicting object ids', async () => {
    const { pipeline, storage, ctxFor, seedRequest } = await setup()
    const request = seedRequest()
    const missing = updateRequest('missing' as Ref<ActionRequest>, requesterSocial, {
      status: ActionRequestStatus.Completed
    })
    const conflicting = updateRequest(
      request._id,
      requesterSocial,
      { status: ActionRequestStatus.Completed },
      foreignProject
    )
    const ctx = ctxFor(accountFor(requesterAccount, requesterSocial))

    await expectForbidden(pipeline.tx(ctx, [missing]))
    await expectForbidden(pipeline.tx(ctx, [conflicting]))
    expect(storage.storedTxes).toHaveLength(0)
  })
})

describe('ActionRequest subclasses', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('finishes writes to a request of a derived class', async () => {
    const { pipeline, context, storage, ctxFor, seedRequest, modelHierarchy } = await setup()
    const derived = 'test:class:DerivedRequest' as Ref<Class<ActionRequest>>
    modelHierarchy.tx(
      new TxFactory(core.account.System).createTxCreateDoc(
        core.class.Class,
        core.space.Model,
        { extends: actionRequest.class.ActionRequest, kind: ClassifierKind.CLASS } as unknown as Data<Class<Doc>>,
        derived
      )
    )
    jest
      .spyOn(context.hierarchy, 'isDerived')
      .mockImplementation((_class, from) => modelHierarchy.isDerived(_class, from))
    const request = seedRequest('request', { _class: derived })
    const factory = new TxFactory(requesterSocial)
    const complete = factory.createTxCollectionCUD(
      actionRequest.mixin.ActionRequestTarget,
      issueId,
      project,
      'actionRequests',
      factory.createTxUpdateDoc(derived, project, request._id, { status: ActionRequestStatus.Completed })
    )
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error('The write did not finish'))
      }, 1000)
    })

    try {
      await Promise.race([pipeline.tx(ctxFor(accountFor(requesterAccount, requesterSocial)), [complete]), timeout])
    } finally {
      clearTimeout(timer)
    }

    expect(storage.requests.get(request._id)?.status).toBe(ActionRequestStatus.Completed)
  })
})

describe('ActionRequest counter hardening', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('rejects counter writes through a spoofed objectClass and nested fields', async () => {
    const { pipeline, storage, ctxFor } = await setup()
    const tx = new TxFactory(requesterSocial).createTxUpdateDoc(core.class.Doc, project, issueId, {
      [actionRequest.mixin.ActionRequestTarget]: {
        openActionRequests: 99,
        actionRequests: 99
      }
    })
    const ctx = ctxFor(accountFor(requesterAccount, requesterSocial))

    await expectForbidden(pipeline.tx(ctx, [tx]))

    expect(storage.storedTxes).toHaveLength(0)
    expect(ctx.contextData.broadcast.txes).toHaveLength(0)
  })

  it('checks counter fields for every task class', async () => {
    const { pipeline, storage, ctxFor, modelHierarchy } = await setup()
    const domain = modelHierarchy.getDomain(tracker.class.Issue)
    const taskClasses = modelHierarchy
      .getDescendants(core.class.Doc)
      .filter((_class) => modelHierarchy.findDomain(_class) === domain)
    expect(taskClasses).toEqual(
      expect.arrayContaining([tracker.class.Issue, actionRequest.mixin.ActionRequestTarget, lead.class.Lead])
    )
    const factory = new TxFactory(requesterSocial)
    const counters = { openActionRequests: 99 }
    const accepted: string[] = []
    for (const objectClass of taskClasses) {
      const id = `document-${objectClass}` as Ref<Doc>
      const writes = [
        factory.createTxUpdateDoc<Doc>(objectClass, project, id, {
          [actionRequest.mixin.ActionRequestTarget]: counters
        }),
        factory.createTxMixin<Doc, Doc>(id, objectClass, project, actionRequest.mixin.ActionRequestTarget, counters)
      ]
      for (const tx of writes) {
        await pipeline.tx(ctxFor(accountFor(requesterAccount, requesterSocial)), [tx]).then(
          () => accepted.push(`${objectClass} ${tx._class}`),
          (err) => {
            expect(err).toMatchObject({ status: { code: platform.status.Forbidden } })
          }
        )
      }
    }

    expect(accepted).toEqual([])
    expect(storage.storedTxes).toHaveLength(0)
  })

  it.each([
    'actionRequests',
    'openActionRequests',
    `${actionRequest.mixin.ActionRequestTarget}.actionRequests`,
    `${actionRequest.mixin.ActionRequestTarget}.openActionRequests`
  ])('reserves the collection name %s', async (collection) => {
    const { pipeline, storage, ctxFor } = await setup()
    const factory = new TxFactory(requesterSocial)
    const create = factory.createTxCollectionCUD(
      tracker.class.Issue,
      issueId,
      project,
      collection,
      factory.createTxCreateDoc(chunter.class.ChatMessage, project, { message: '' } as unknown as Data<ChatMessage>)
    )
    const move = factory.createTxUpdateDoc(chunter.class.ChatMessage, project, commentId, { collection })
    const ctx = ctxFor(accountFor(requesterAccount, requesterSocial))

    await expectForbidden(pipeline.tx(ctx, [create]))
    await expectForbidden(pipeline.tx(ctx, [move]))

    expect(storage.storedTxes).toHaveLength(0)
  })

  it('leaves ordinary writes to other tasks alone', async () => {
    const { pipeline, storage, ctxFor } = await setup()
    const tx = new TxFactory(requesterSocial).createTxUpdateDoc(lead.class.Lead, project, 'lead' as Ref<Lead>, {
      title: 'Renamed'
    })

    await pipeline.tx(ctxFor(accountFor(requesterAccount, requesterSocial)), [tx])

    expect(storage.storedTxes).toHaveLength(1)
  })

  it.each([
    { $unset: { [actionRequest.mixin.ActionRequestTarget]: true } },
    { $rename: { foo: actionRequest.mixin.ActionRequestTarget } },
    { $inc: { [`${actionRequest.mixin.ActionRequestTarget}.openActionRequests`]: 1 } },
    { $push: { [`${actionRequest.mixin.ActionRequestTarget}.actionRequests`]: 'forged' } },
    { $pull: { [`${actionRequest.mixin.ActionRequestTarget}.actionRequests`]: 'forged' } }
  ])('rejects counter writes through operators: %j', async (operations) => {
    const { pipeline, storage, ctxFor } = await setup()
    const tx = new TxFactory(requesterSocial).createTxUpdateDoc(core.class.Doc, project, issueId, operations)
    const ctx = ctxFor(accountFor(requesterAccount, requesterSocial))

    await expectForbidden(pipeline.tx(ctx, [tx]))

    expect(storage.storedTxes).toHaveLength(0)
    expect(ctx.contextData.broadcast.txes).toHaveLength(0)
  })

  it('rejects moving a foreign document into a counter collection before trigger processing', async () => {
    const { pipeline, storage, ctxFor } = await setup(true)
    const factory = new TxFactory(requesterSocial)
    const update = factory.createTxUpdateDoc(chunter.class.ChatMessage, project, commentId, {
      attachedTo: issueId,
      attachedToClass: actionRequest.mixin.ActionRequestTarget,
      collection: 'openActionRequests'
    })
    const tx = factory.createTxCollectionCUD(tracker.class.Issue, foreignIssueId, project, 'comments', update)
    const ctx = ctxFor(accountFor(requesterAccount, requesterSocial))

    await expectForbidden(pipeline.tx(ctx, [tx]))

    expect(storage.storedTxes).toHaveLength(0)
    expect(ctx.contextData.broadcast.txes).toHaveLength(0)
  })

  it('rejects a direct counter TxMixin before trigger processing and logs the reason', async () => {
    const { pipeline, storage, ctxFor } = await setup(true)
    const tx = new TxFactory(requesterSocial).createTxMixin(
      issueId,
      tracker.class.Issue,
      project,
      actionRequest.mixin.ActionRequestTarget,
      { actionRequests: 99 }
    )
    const ctx = ctxFor(accountFor(requesterAccount, requesterSocial))
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})

    await expectForbidden(pipeline.tx(ctx, [tx]))

    expect(storage.storedTxes).toHaveLength(0)
    expect(warn).toHaveBeenCalledWith(
      'Action request rejected',
      'source="test"',
      'reason="Action request counters are server-owned"'
    )
  })
})
