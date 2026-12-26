// SPDX-License-Identifier: EPL-2.0

import core, {
  AccountRole,
  ClassifierKind,
  DOMAIN_CONFIGURATION,
  DOMAIN_MODEL,
  DOMAIN_SPACE,
  Hierarchy,
  MeasureMetricsContext,
  ModelDb,
  TxFactory,
  generateId,
  type Account,
  type AccountUuid,
  type Class,
  type Data,
  type Doc,
  type DocumentQuery,
  type DocumentUpdate,
  type Domain,
  type FindResult,
  type Interface,
  type MeasureContext,
  type PersonId,
  type Ref,
  type SessionData,
  type Space,
  type SpaceType,
  type TypedSpace,
  type Tx,
  type TxApplyIf,
  type TxCreateDoc,
  type WorkspaceUuid
} from '@hcengineering/core'
import {
  ApplyTxMiddleware,
  ConfigurationMiddleware,
  ModifiedMiddleware,
  NormalizeTxMiddleware,
  SpacePermissionsMiddleware,
  SpaceSecurityMiddleware
} from '@hcengineering/middleware'
import platform, { PlatformError, Severity, setMetadata, Status, type IntlString } from '@hcengineering/platform'
import type { RateLimitInfo } from '@hcengineering/rpc'
import {
  BaseMiddleware,
  createInMemoryAdapter,
  type ClientSessionCtx,
  type DbAdapter,
  type Middleware,
  type PipelineContext,
  type ServerFindOptions,
  type Session,
  type SessionManager,
  type TxMiddlewareResult
} from '@hcengineering/server-core'
import serverToken, { generateToken } from '@hcengineering/server-token'
import express from 'express'
import type { Server } from 'http'
import { registerRPC } from '../rpc'
import { createClass, genMinModel } from './minmodel'

const WORKSPACE = '123e4567-e89b-12d3-a456-426614174001' as WorkspaceUuid
const SECOND_WORKSPACE = '123e4567-e89b-12d3-a456-426614174003' as WorkspaceUuid
const USER = '123e4567-e89b-12d3-a456-426614174000' as AccountUuid
const SECOND_USER = '123e4567-e89b-12d3-a456-426614174002' as AccountUuid
const MEMBER = 'members' as Ref<Space> // Private, the account is a member.
const PUBLIC = 'public' as Ref<Space> // Public, the account is not a member.
const HIDDEN = 'hidden' as Ref<Space> // Private, the account is not a member.
const ARCHIVED = 'archived' as Ref<Space>
const RESTRICTED = 'restricted' as Ref<TypedSpace>
const SPACE_TYPE = 'bulk-space-type' as Ref<SpaceType>
const EXAMPLE_DOMAIN = 'bulk-test' as Domain
const OTHER_DOMAIN = 'bulk-other' as Domain
const EXAMPLE = 'test.class.BulkDocument' as Ref<Class<Doc>>
const CHILD = 'test.class.BulkChild' as Ref<Class<Doc>>
const SIBLING = 'test.class.BulkSibling' as Ref<Class<Doc>>
const PLAIN = 'test.class.BulkPlain' as Ref<Class<Doc>>
const OTHER = 'test.class.BulkOther' as Ref<Class<Doc>>
const PROTECTED_CLASS = 'test.class.Configuration' as Ref<Class<Doc>>
const INTERFACE = 'test.interface.BulkInterface' as Ref<Interface<Doc>>
const UNKNOWN_CLASS = 'test.class.Unknown' as Ref<Class<Doc>>
const DOCUMENT = { class: EXAMPLE, attributes: {} }
const TEST_SECRET = 'test-secret'

interface StorageHooks {
  // Space reads by ID beyond this count reject; a request reads the space of a group before submission.
  rejectSpaceLookupsAfter: number
  // While set, space reads by ID wait here until their entry is called.
  heldSpaceLookups: Array<() => void> | undefined
  // Rejects document lookups by ID, the reads that surround a submission.
  rejectReads: boolean
  // Error thrown by storage-level reads, including readback after a submission.
  readError: Error | undefined
  // Creates of these IDs resolve without storing the document, like a swallowed storage error.
  skipIds: Set<Ref<Doc>>
  // Creates of this domain reject after the earlier documents of the same submission were stored.
  failDomain: Domain | undefined
}

/** In-memory storage below the security middlewares. It stores every domain and reports failures on demand. */
class TestStorage extends BaseMiddleware {
  readonly writes: Tx[] = []
  private spaceLookups = 0

  constructor (
    context: PipelineContext,
    readonly data: DbAdapter,
    private readonly hooks: StorageHooks
  ) {
    super(context)
  }

  override async findAll<T extends Doc> (
    _ctx: MeasureContext<SessionData>,
    _class: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: ServerFindOptions<T>
  ): Promise<FindResult<T>> {
    if (_class === core.class.Space && query._id !== undefined) {
      this.spaceLookups += 1
      if (this.spaceLookups > this.hooks.rejectSpaceLookupsAfter) throw new Error('space lookup failed')
      const held = this.hooks.heldSpaceLookups
      if (held !== undefined) {
        await new Promise<void>((resolve) => {
          held.push(resolve)
        })
      }
    } else if (this.hooks.rejectReads && query._id !== undefined) {
      throw new Error('document lookup failed')
    }
    return await this.data.findAll(_ctx, _class, query, options)
  }

  override async groupBy<T> (_ctx: MeasureContext<SessionData>, domain: Domain, field: string): Promise<Map<T, number>> {
    const result = new Map<T, number>()
    for (const doc of await this.data.findAll(_ctx, core.class.Doc, {})) {
      if (this.context.hierarchy.getDomain(doc._class) !== domain) continue
      const key = (doc as unknown as Record<string, unknown>)[field] as T
      result.set(key, (result.get(key) ?? 0) + 1)
    }
    return result
  }

  /** Storage-level read by ID: every class of the domain, independent of read access. */
  async load (ctx: MeasureContext, domain: Domain, ids: Ref<Doc>[]): Promise<Doc[]> {
    const docs = await this.data.load(ctx, domain, ids)
    return docs.filter((doc) => this.context.hierarchy.getDomain(doc._class) === domain)
  }

  override async tx (_ctx: MeasureContext, txes: Tx[]): Promise<TxMiddlewareResult> {
    this.writes.push(...txes)
    for (const tx of txes) {
      if (tx._class === core.class.TxCreateDoc) {
        const create = tx as TxCreateDoc<Doc>
        if (this.context.hierarchy.getDomain(create.objectClass) === this.hooks.failDomain) {
          throw new Error('insert failed')
        }
        if (this.hooks.skipIds.has(create.objectId)) continue
      }
      await this.data.tx(_ctx, tx)
    }
    return {}
  }
}

describe('bulk write HTTP', () => {
  let server: Server
  let baseUrl: string
  let txRaw: jest.MockedFunction<Session['txRaw']>
  let account: Account
  let userAccount: Account
  let secondAccount: Account
  let rateLimit: RateLimitInfo | undefined
  let storage: TestStorage
  let hooks: StorageHooks
  let head: Middleware
  let operation: MeasureContext<SessionData>
  let spaces: TxFactory
  const token = generateToken(USER, WORKSPACE, undefined, TEST_SECRET)
  const secondToken = generateToken(SECOND_USER, WORKSPACE, undefined, TEST_SECRET)
  const secondWorkspaceToken = generateToken(USER, SECOND_WORKSPACE, undefined, TEST_SECRET)
  const secondWorkspaceTokenOfSecondUser = generateToken(SECOND_USER, SECOND_WORKSPACE, undefined, TEST_SECRET)

  beforeEach(async () => {
    setMetadata(serverToken.metadata.Secret, TEST_SECRET)
    rateLimit = undefined
    hooks = {
      rejectSpaceLookupsAfter: Number.POSITIVE_INFINITY,
      heldSpaceLookups: undefined,
      rejectReads: false,
      readError: undefined,
      skipIds: new Set(),
      failDomain: undefined
    }
    const measure = new MeasureMetricsContext('test', {})
    const hierarchy = new Hierarchy()
    const model = new TxFactory(core.account.System)
    const optIn = (...classes: Ref<Class<Doc>>[]): Tx[] =>
      classes.map((_class) =>
        model.createTxMixin(_class, core.class.Class, core.space.Model, core.mixin.BulkCreate, { enabled: true })
      )
    for (const tx of [
      // The minimal model keeps spaces in the model domain. Real spaces have their own domain,
      // which is what routes space reads through the read-access check.
      ...genMinModel().filter((tx) => tx.objectId !== core.class.Space),
      createClass(core.class.Space, {
        label: 'Space' as IntlString,
        extends: core.class.Doc,
        kind: ClassifierKind.CLASS,
        domain: DOMAIN_SPACE
      }),
      createClass(core.class.TypedSpace, {
        label: 'Typed space' as IntlString,
        extends: core.class.Space,
        kind: ClassifierKind.CLASS
      }),
      ...[core.class.SpaceType, core.class.Role, core.class.Permission].map((id) =>
        createClass(id, {
          label: 'Permissions model' as IntlString,
          extends: core.class.Doc,
          kind: ClassifierKind.CLASS
        })
      ),
      createClass(core.class.TxApplyIf, {
        kind: ClassifierKind.CLASS,
        label: 'Conditional write' as IntlString,
        extends: core.class.Tx
      }),
      createClass(core.mixin.BulkCreate, {
        kind: ClassifierKind.MIXIN,
        label: 'Bulk create' as IntlString,
        extends: core.class.Class,
        domain: DOMAIN_MODEL
      }),
      model.createTxCreateDoc(
        core.class.Interface,
        core.space.Model,
        { kind: ClassifierKind.INTERFACE, label: 'Bulk interface' as IntlString },
        INTERFACE
      ),
      createClass(EXAMPLE, {
        kind: ClassifierKind.CLASS,
        label: 'Example' as IntlString,
        extends: core.class.Doc,
        domain: EXAMPLE_DOMAIN
      }),
      createClass(CHILD, { kind: ClassifierKind.CLASS, label: 'Child' as IntlString, extends: EXAMPLE }),
      createClass(SIBLING, {
        kind: ClassifierKind.CLASS,
        label: 'Sibling' as IntlString,
        extends: core.class.Doc,
        domain: EXAMPLE_DOMAIN
      }),
      createClass(PLAIN, {
        kind: ClassifierKind.CLASS,
        label: 'Not opted in' as IntlString,
        extends: core.class.Doc,
        domain: EXAMPLE_DOMAIN
      }),
      createClass(OTHER, {
        kind: ClassifierKind.CLASS,
        label: 'Other domain' as IntlString,
        extends: core.class.Doc,
        domain: OTHER_DOMAIN
      }),
      createClass(PROTECTED_CLASS, {
        kind: ClassifierKind.CLASS,
        label: 'Protected configuration' as IntlString,
        extends: core.class.Doc,
        domain: DOMAIN_CONFIGURATION
      }),
      ...optIn(EXAMPLE, SIBLING, OTHER, PROTECTED_CLASS)
    ]) {
      hierarchy.tx(tx)
    }
    const context: PipelineContext = {
      hierarchy,
      workspace: { uuid: WORKSPACE, url: '' },
      modelDb: new ModelDb(hierarchy),
      branding: null,
      contextVars: {}
    }
    const adapter = await createInMemoryAdapter(measure, hierarchy, '', context.workspace)
    storage = new TestStorage(context, adapter, hooks)
    context.lowLevelStorage = {
      load: async (ctx, domain, ids) => {
        if (hooks.readError !== undefined) throw hooks.readError
        if (hooks.rejectReads) throw new Error('document lookup failed')
        return await storage.load(ctx, domain, ids)
      },
      find: adapter.find.bind(adapter),
      upload: adapter.upload.bind(adapter),
      clean: adapter.clean.bind(adapter),
      groupBy: adapter.groupBy.bind(adapter),
      rawFindAll: adapter.rawFindAll.bind(adapter),
      rawUpdate: adapter.rawUpdate.bind(adapter),
      rawDeleteMany: adapter.rawDeleteMany.bind(adapter),
      traverse: adapter.traverse.bind(adapter),
      getDomainHash: adapter.getDomainHash.bind(adapter)
    }
    spaces = new TxFactory(core.account.System)
    const spaceAttributes: Array<[Ref<Space>, Data<Space>]> = [
      [MEMBER, { name: 'Member space', description: '', private: true, archived: false, members: [USER, SECOND_USER] }],
      [PUBLIC, { name: 'Public space', description: '', private: false, archived: false, members: [] }],
      [HIDDEN, { name: 'Hidden space', description: '', private: true, archived: false, members: [] }],
      [ARCHIVED, { name: 'Archived space', description: '', private: false, archived: true, members: [USER] }]
    ]
    for (const [id, attributes] of spaceAttributes) {
      await storage.data.tx(measure, spaces.createTxCreateDoc(core.class.Space, core.space.Space, attributes, id))
    }
    await context.modelDb.tx(
      model.createTxCreateDoc(
        core.class.SpaceType,
        core.space.Model,
        { name: 'Restricted', descriptor: generateId(), targetClass: core.class.TypedSpace, roles: 0 },
        SPACE_TYPE
      )
    )
    await context.modelDb.tx(
      model.createTxCreateDoc(core.class.Permission, core.space.Model, {
        label: 'Create example documents' as IntlString,
        txClass: core.class.TxCreateDoc,
        objectClass: EXAMPLE
      })
    )
    await storage.data.tx(
      measure,
      spaces.createTxCreateDoc(
        core.class.TypedSpace,
        core.space.Space,
        {
          name: 'Restricted space',
          description: '',
          private: true,
          archived: false,
          members: [USER],
          type: SPACE_TYPE,
          restricted: true
        },
        RESTRICTED
      )
    )
    // Use the production order for normalization, timestamping, access checks and conditional apply.
    const apply = await ApplyTxMiddleware.create(measure, context, storage)
    const configuration = await ConfigurationMiddleware.create(measure, context, apply)
    const permissions = await SpacePermissionsMiddleware.create(measure, context, configuration)
    const security = await SpaceSecurityMiddleware.create(false, measure, context, permissions)
    const modified = await ModifiedMiddleware.create(measure, context, security)
    head = await NormalizeTxMiddleware.create(measure, context, modified)
    const socialId = 'email:bulk@example.test' as PersonId
    userAccount = {
      uuid: USER,
      role: AccountRole.User,
      primarySocialId: socialId,
      socialIds: [socialId],
      fullSocialIds: []
    }
    secondAccount = { ...userAccount, uuid: SECOND_USER }
    account = userAccount
    operation = measure as MeasureContext<SessionData>
    operation.contextData = {
      account,
      admin: false,
      broadcast: { txes: [], targets: {}, queue: [], sessions: {} },
      contextCache: new Map(),
      removedMap: new Map(),
      service: 'test',
      sessionId: 'test',
      workspace: context.workspace,
      socialStringsToUsers: new Map()
    }

    // The middlewares read the account from the context; tests switch it with the session.
    Object.defineProperty(operation.contextData, 'account', { get: () => account, enumerable: true })
    const ctx = { ctx: operation, pipeline: { context } }
    txRaw = jest.fn(async (_ctx: ClientSessionCtx, tx: Tx) => {
      return {
        result: await head.tx(operation, [tx]),
        broadcastPromise: Promise.resolve(),
        asyncsPromise: undefined
      }
    })
    const session = {
      workspace: { uuid: WORKSPACE },
      token: {},
      getUser: () => account.uuid,
      getRawAccount: () => account,
      isUpgradeClient: () => false,
      findAllRaw: async (
        _ctx: ClientSessionCtx,
        _class: Ref<Class<Doc>>,
        query: DocumentQuery<Doc>,
        options?: ServerFindOptions<Doc>
      ) => await head.findAll(operation, _class, query, options),
      txRaw,
      ping: async () => {}
    } as unknown as Session
    const otherWorkspaceSession: Session = {
      ...session,
      workspace: { ...session.workspace, uuid: SECOND_WORKSPACE }
    }
    const sessionsByWorkspace = new Map<WorkspaceUuid, Session>([
      [WORKSPACE, session],
      [SECOND_WORKSPACE, otherWorkspaceSession]
    ])
    const sessions: Pick<SessionManager, 'addSession' | 'handleRPC'> = {
      addSession: async (_ctx, _socket, decodedToken) => ({
        session: sessionsByWorkspace.get(decodedToken.workspace) as Session,
        workspaceId: decodedToken.workspace,
        context: measure
      }),
      handleRPC: async (_ctx, _session, _method, _socket, cb) => {
        if (rateLimit?.remaining === 0) return rateLimit
        await cb(ctx as ClientSessionCtx, rateLimit)
        return undefined
      }
    }
    const app = express()
    registerRPC(app, sessions as SessionManager, measure, '')
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Expected TCP address')
    baseUrl = `http://127.0.0.1:${address.port}/api/v1`
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    await new Promise<void>((resolve, reject) => {
      server.close((err) => {
        if (err != null) reject(err)
        else resolve()
      })
    })
  })

  async function post (
    key: string,
    body: unknown,
    bearer = token,
    workspace = WORKSPACE,
    signal?: AbortSignal
  ): Promise<globalThis.Response> {
    return await fetch(`${baseUrl}/bulk-write/${workspace}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(body),
      ...(signal !== undefined ? { signal } : {})
    })
  }

  async function postWithAuthorization (key: string, authorization?: string): Promise<globalThis.Response> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', 'Idempotency-Key': key }
    if (authorization !== undefined) headers.Authorization = authorization
    return await fetch(`${baseUrl}/bulk-write/${WORKSPACE}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ groups: [group()] })
    })
  }

  function group (space = MEMBER, count = 1): { space: Ref<Space>, documents: Array<typeof DOCUMENT> } {
    return { space, documents: Array.from({ length: count }, () => DOCUMENT) }
  }

  function withId (id: Ref<Doc>, _class = EXAMPLE): { _id: Ref<Doc>, class: Ref<Class<Doc>>, attributes: {} } {
    return { ...DOCUMENT, _id: id, class: _class }
  }

  function writes (): Tx[] {
    return storage.writes
  }

  async function seed (_class: Ref<Class<Doc>>, space: Ref<Space>, id: Ref<Doc>): Promise<void> {
    await storage.data.tx(operation, spaces.createTxCreateDoc(_class, space, {}, id))
  }

  /** Changes a space the way the server does, so the read-access state follows. */
  async function updateSpace (id: Ref<Space>, operations: DocumentUpdate<Space>): Promise<void> {
    await head.tx(operation, [spaces.createTxUpdateDoc(core.class.Space, core.space.Space, id, operations)])
  }

  it('authorizes groups in order and only forwards the permitted groups', async () => {
    const response = await post('partial', { groups: [group(), group(HIDDEN), group()] })
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result.groups.map(({ status }: { status: string }) => status)).toEqual([
      'acknowledged',
      'forbidden',
      'acknowledged'
    ])
    expect(txRaw).toHaveBeenCalledTimes(2)
    expect(writes()).toHaveLength(2)
    expect(writes().map((tx) => tx.objectSpace)).toEqual([MEMBER, MEMBER])
    expect(result.groups[0].ids).toHaveLength(1)
  })

  it('sends 100 creates in one HTTP request with four result groups', async () => {
    const factory = new TxFactory(account.primarySocialId)
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    for (let index = 0; index < 4; index++) {
      const txes = Array.from({ length: 25 }, () => factory.createTxCreateDoc(EXAMPLE, MEMBER, {}))
      const apply = factory.createTxApplyIf(MEMBER, undefined, [], [], txes, undefined)
      const response = await fetch(`${baseUrl}/tx/${WORKSPACE}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(apply)
      })
      expect(response.status).toBe(200)
      await response.json()
    }
    expect(writes()).toHaveLength(100)
    expect(txRaw).toHaveBeenCalledTimes(4)

    const start = writes().length
    const groups = Array.from({ length: 4 }, () => group(MEMBER, 25))
    const response = await post('four-groups', { groups })
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result.groups).toHaveLength(4)
    for (const groupResult of result.groups) {
      expect(groupResult.status).toBe('acknowledged')
      expect(groupResult.ids).toHaveLength(25)
    }
    expect(writes().slice(start)).toHaveLength(100)
    expect(txRaw).toHaveBeenCalledTimes(8)
  })

  it('replays identical bytes with the recorded results and rejects a different body', async () => {
    const input = { groups: [group()] }
    const first = await post('retry', input)
    expect(first.status).toBe(200)
    const replay = await post('retry', input)
    expect(replay.status).toBe(200)
    expect(await replay.json()).toEqual(await first.json())
    const conflict = await post('retry', { groups: [group(), group()] })
    expect(conflict.status).toBe(409)
    expect(writes()).toHaveLength(1)
  })

  it('writes to a visible public space without membership and rejects a hidden or archived space', async () => {
    const response = await post('spaces', { groups: [group(PUBLIC), group(HIDDEN), group(ARCHIVED)] })
    expect(response.status).toBe(200)
    const { groups } = await response.json()
    expect(groups.map(({ status }: { status: string }) => status)).toEqual(['acknowledged', 'forbidden', 'forbidden'])
    expect(txRaw).toHaveBeenCalledTimes(1)
    expect(writes().map((tx) => tx.objectSpace)).toEqual([PUBLIC])
    expect(await storage.load(operation, EXAMPLE_DOMAIN, groups[0].ids)).toHaveLength(1)
  })

  it('rejects a replay once the space of an acknowledged group is no longer visible', async () => {
    const input = { groups: [group(PUBLIC)] }
    expect((await post('revoke', input)).status).toBe(200)
    await updateSpace(PUBLIC, { private: true })
    const replay = await post('revoke', input)
    expect(replay.status).toBe(403)
    expect(writes().filter((tx) => tx._class === core.class.TxCreateDoc)).toHaveLength(1)
  })

  it('uses the same successful rate limit headers as ping', async () => {
    rateLimit = { limit: 100, remaining: 1, current: 99, reset: 1234, retryAfter: 1000 }
    const bulk = await post('rate-headers', { groups: [group()] })
    const ping = await fetch(`${baseUrl}/ping/${WORKSPACE}`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    expect(bulk.status).toBe(200)
    expect(ping.status).toBe(200)
    for (const header of ['x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'retry-after-ms']) {
      expect(bulk.headers.get(header)).toBe(ping.headers.get(header))
    }
  })

  /** Submits one request that leaves a receipt. */
  async function leaveReceipt (key: string, bearer = token, workspace = WORKSPACE): Promise<void> {
    const response = await post(key, { groups: [group()] }, bearer, workspace)
    expect(response.status).toBe(200)
    expect((await response.json()).groups[0].status).toBe('acknowledged')
  }

  it('drops the oldest completed receipt instead of rejecting a request', async () => {
    const first = { groups: [{ space: MEMBER, documents: [withId(generateId())] }] }
    const second = { groups: [{ space: MEMBER, documents: [withId(generateId())] }] }
    await (await post('first', first)).json()
    const recorded = await (await post('second', second)).json()
    for (let index = 0; index < 15; index++) await leaveReceipt(`receipt-${index}`)
    expect(writes()).toHaveLength(17)

    const replay = await post('second', second)
    expect(await replay.json()).toEqual(recorded)
    // The receipt of the first request is gone. Its supplied ID keeps a late repeat from creating a duplicate.
    const late = await post('first', first)
    expect(late.status).toBe(200)
    expect(await late.json()).toEqual({ groups: [{ status: 'exists' }] })
    expect(writes()).toHaveLength(17)
  })

  it('keeps the receipts when later requests write nothing', async () => {
    const input = { groups: [group()] }
    const recorded = await (await post('kept', input)).json()
    for (let index = 0; index < 15; index++) await leaveReceipt(`receipt-${index}`)
    for (let index = 0; index < 20; index++) {
      const denied = await post(`denied-${index}`, { groups: [group(HIDDEN)] })
      expect(await denied.json()).toEqual({ groups: [{ status: 'forbidden' }] })
    }
    expect(await (await post('kept', input)).json()).toEqual(recorded)
    expect(writes()).toHaveLength(16)
  })

  it('counts the receipts of an account across workspaces and leaves other accounts alone', async () => {
    const input = { groups: [{ space: MEMBER, documents: [withId(generateId())] }] }
    account = secondAccount
    const recorded = await (await post('shared-key', input, secondToken)).json()
    account = userAccount
    const own = { groups: [{ space: MEMBER, documents: [withId(generateId())] }] }
    await (await post('shared-key', own)).json()
    for (let index = 0; index < 16; index++) {
      await leaveReceipt(`receipt-${index}`, secondWorkspaceToken, SECOND_WORKSPACE)
    }
    expect(await (await post('shared-key', own)).json()).toEqual({ groups: [{ status: 'exists' }] })

    account = secondAccount
    expect(await (await post('shared-key', input, secondToken)).json()).toEqual(recorded)
  })

  it('never drops the receipt of a request that is still running', async () => {
    const submit = txRaw.getMockImplementation()
    if (submit === undefined) throw new Error('Expected session submission')
    let release: () => void = () => {}
    const blocked = new Promise<void>((resolve) => {
      release = resolve
    })
    let started: () => void = () => {}
    const running = new Promise<void>((resolve) => {
      started = resolve
    })
    txRaw.mockImplementationOnce(async (ctx, tx) => {
      started()
      await blocked
      return await submit(ctx, tx)
    })
    const input = { groups: [group()] }
    const pending = post('running', input)
    await running
    for (let index = 0; index < 20; index++) {
      await leaveReceipt(`receipt-${index}`, secondWorkspaceToken, SECOND_WORKSPACE)
    }
    const repeat = await post('running', input)
    expect(repeat.status).toBe(429)
    expect(await repeat.json()).toEqual({ error: 'batch_in_progress' })
    release()
    const recorded = await (await pending).json()
    expect(recorded.groups[0].status).toBe('acknowledged')
    expect(await (await post('running', input)).json()).toEqual(recorded)
    expect(writes()).toHaveLength(21)
  })

  it('limits the running requests of an account without blocking another account', async () => {
    rateLimit = { limit: 100, remaining: 90, current: 10, reset: 1234, retryAfter: 1000 }
    const submit = txRaw.getMockImplementation()
    if (submit === undefined) throw new Error('Expected session submission')
    let release: () => void = () => {}
    const blocked = new Promise<void>((resolve) => {
      release = resolve
    })
    txRaw.mockImplementation(async (ctx, tx) => {
      if (account === userAccount) await blocked
      return await submit(ctx, tx)
    })
    const pending = Array.from(
      { length: 17 },
      async (_, index) => await post(`running-${index}`, { groups: [group()] })
    )
    const full = await Promise.race(pending)
    expect(full.status).toBe(429)
    expect(await full.json()).toEqual({ error: 'receipt_capacity' })
    const seconds = Number(full.headers.get('retry-after'))
    expect(seconds).toBeGreaterThanOrEqual(1)
    expect(seconds).toBeLessThanOrEqual(2)
    expect(full.headers.get('retry-after-ms')).toBe(String(seconds * 1000))

    account = secondAccount
    const other = await post('other-account', { groups: [group()] }, secondWorkspaceTokenOfSecondUser, SECOND_WORKSPACE)
    expect(other.status).toBe(200)
    expect((await other.json()).groups[0].status).toBe('acknowledged')
    account = userAccount
    release()
    const statuses = (await Promise.all(pending)).map(({ status }) => status)
    expect(statuses.filter((status) => status === 200)).toHaveLength(16)
  })

  it('drops only one own receipt per write while other accounts have requests running at the limit', async () => {
    const accounts = Array.from({ length: 65 }, (_, index) => {
      const uuid = `123e4567-e89b-12d3-a456-4266141750${String(index).padStart(2, '0')}` as AccountUuid
      return { account: { ...userAccount, uuid }, bearer: generateToken(uuid, WORKSPACE, undefined, TEST_SECRET) }
    })
    const [a, b] = accounts
    const newcomer = accounts[64]
    const send = async (from: typeof a, key: string, space = PUBLIC): Promise<any> => {
      account = from.account
      const response = await post(key, { groups: [group(space)] }, from.bearer)
      return { status: response.status, body: await response.json() }
    }
    const recorded = new Map<string, unknown>()
    for (const from of accounts.slice(0, 64)) {
      for (let index = 0; index < 16; index++) {
        const { status, body } = await send(from, `receipt-${index}`)
        expect(status).toBe(200)
        recorded.set(`${from.account.uuid}-${index}`, body)
      }
    }
    expect(writes()).toHaveLength(1024)
    expect(await send(newcomer, 'new')).toEqual({ status: 429, body: { error: 'receipt_capacity' } })

    const held: Array<() => void> = []
    const heldCount = async (count: number): Promise<void> => {
      while (held.length < count) await new Promise((resolve) => setTimeout(resolve, 5))
    }
    hooks.heldSpaceLookups = held
    const writing = send(b, 'new')
    await heldCount(1)
    const denied = [send(a, 'denied-1', HIDDEN), send(a, 'denied-2', HIDDEN)]
    await heldCount(3)
    hooks.heldSpaceLookups = undefined
    account = b.account
    held[0]()
    expect((await writing).body.groups[0].status).toBe('acknowledged')
    account = a.account
    held[1]()
    held[2]()
    for (const { body } of await Promise.all(denied)) expect(body).toEqual({ groups: [{ status: 'forbidden' }] })
    // Requests that write nothing give their place back, however many there are.
    for (let index = 0; index < 20; index++) {
      expect((await send(a, `later-${index}`, HIDDEN)).body).toEqual({ groups: [{ status: 'forbidden' }] })
    }

    expect(writes()).toHaveLength(1025)
    for (let index = 0; index < 16; index++) {
      expect((await send(a, `receipt-${index}`)).body).toEqual(recorded.get(`${a.account.uuid}-${index}`))
      if (index === 0) continue
      expect((await send(b, `receipt-${index}`)).body).toEqual(recorded.get(`${b.account.uuid}-${index}`))
    }
    expect(writes()).toHaveLength(1025)
    expect((await send(newcomer, 'new')).status).toBe(429)
  }, 120_000)

  it('does not retain a receipt when the space check fails before any write', async () => {
    hooks.rejectSpaceLookupsAfter = 0
    for (let index = 0; index < 20; index++) {
      const response = await post(`unchecked-${index}`, { groups: [group()] })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ groups: [{ status: 'not_attempted' }] })
    }
    expect(txRaw).not.toHaveBeenCalled()
    hooks.rejectSpaceLookupsAfter = Number.POSITIVE_INFINITY
    const write = await post('after-unchecked', { groups: [group()] })
    expect(write.status).toBe(200)
    expect((await write.json()).groups[0].status).toBe('acknowledged')
  })

  it('keeps the earlier results when a later group cannot be checked', async () => {
    hooks.rejectSpaceLookupsAfter = 1
    const input = { groups: [group(), group()] }
    const response = await post('partial-unchecked', input)
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result.groups).toEqual([{ status: 'acknowledged', ids: [expect.any(String)] }, { status: 'not_attempted' }])
    expect(txRaw).toHaveBeenCalledTimes(1)
    hooks.rejectSpaceLookupsAfter = Number.POSITIVE_INFINITY
    expect(await (await post('partial-unchecked', input)).json()).toEqual(result)
    expect(txRaw).toHaveBeenCalledTimes(1)
  })

  it('does not charge a separate point budget for document count', async () => {
    for (let index = 0; index < 4; index++) {
      const response = await post(`full-batch-${index}`, { groups: [group(MEMBER, 128)] })
      expect(response.status).toBe(200)
      await response.json()
    }
    expect(writes()).toHaveLength(512)
    expect(txRaw).toHaveBeenCalledTimes(4)
  })

  it('uses the same admitted request and 429 conventions as ping', async () => {
    rateLimit = { limit: 2, remaining: 1, current: 1, reset: 1234 }
    const lastPing = await fetch(`${baseUrl}/ping/${WORKSPACE}`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    const lastBulk = await post('last-slot', { groups: [group()] })
    expect(lastPing.status).toBe(200)
    expect(lastBulk.status).toBe(lastPing.status)
    expect(lastBulk.headers.get('x-ratelimit-remaining')).toBe(lastPing.headers.get('x-ratelimit-remaining'))

    rateLimit = { limit: 2, remaining: 0, current: 2, reset: 2345, retryAfter: 1500 }
    const rejectedPing = await fetch(`${baseUrl}/ping/${WORKSPACE}`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    const rejectedBulk = await post('rejected', { groups: [group()] })
    expect(rejectedPing.status).toBe(429)
    expect(rejectedBulk.status).toBe(rejectedPing.status)
    expect(rejectedBulk.headers.get('x-ratelimit-remaining')).toBe(rejectedPing.headers.get('x-ratelimit-remaining'))
    expect(rejectedBulk.headers.get('retry-after')).toBe(rejectedPing.headers.get('retry-after'))
    expect(await rejectedBulk.json()).toEqual(await rejectedPing.json())
    expect(txRaw).toHaveBeenCalledTimes(1)
  })

  it('halts on an uncertain result and reserves the key for the recorded outcome', async () => {
    txRaw.mockRejectedValueOnce(new Error('pipeline interrupted'))
    const input = { groups: [group(), group()] }
    const first = await post('uncertain', input)
    expect(first.status).toBe(200)
    const result = await first.json()
    expect(result.groups[0].status).toBe('unknown')
    expect(result.groups[0].attemptedIds).toHaveLength(1)
    expect(result.groups[1]).toEqual({ status: 'not_attempted' })
    const replay = await post('uncertain', input)
    expect(await replay.json()).toEqual(result)
    expect(txRaw).toHaveBeenCalledTimes(1)
  })

  it('keeps answering after a lookup around a submission failed', async () => {
    hooks.rejectReads = true
    const first = await post('failed-lookup', { groups: [{ space: MEMBER, documents: [withId(generateId())] }] })
    expect(first.status).toBe(200)
    await first.json()
    hooks.rejectReads = false
    const controller = new AbortController()
    const timeout = setTimeout(() => {
      controller.abort()
    }, 2000)
    const second = await post(
      'after-failed-lookup',
      { groups: [{ space: MEMBER, documents: [withId(generateId())] }] },
      token,
      WORKSPACE,
      controller.signal
    ).catch(() => undefined)
    clearTimeout(timeout)
    expect(second?.status).toBe(200)
    expect((await second?.json())?.groups[0].status).toBe('acknowledged')
  })

  it('reports unknown after a partial write across domains and replays it without writing again', async () => {
    hooks.failDomain = OTHER_DOMAIN
    const input = { groups: [{ space: MEMBER, documents: [DOCUMENT, { class: OTHER, attributes: {} }] }] }
    const response = await post('partial-write', input)
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result.groups[0].status).toBe('unknown')
    expect(result.groups[0].attemptedIds).toHaveLength(2)
    const [stored, missing] = result.groups[0].attemptedIds
    // Domains are written one after the other; a failure in the second one does not roll the first back.
    expect(writes()).toHaveLength(2)
    expect(await storage.load(operation, EXAMPLE_DOMAIN, [stored])).toHaveLength(1)
    expect(await storage.load(operation, OTHER_DOMAIN, [missing])).toHaveLength(0)
    hooks.failDomain = undefined
    expect(await (await post('partial-write', input)).json()).toEqual(result)
    expect(txRaw).toHaveBeenCalledTimes(1)
  })

  it('reports unknown when a submitted document is not stored', async () => {
    const dropped = generateId()
    hooks.skipIds.add(dropped)
    const response = await post('dropped', { groups: [{ space: MEMBER, documents: [withId(dropped), DOCUMENT] }] })
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result.groups[0].status).toBe('unknown')
    expect(result.groups[0].attemptedIds[0]).toBe(dropped)
    expect(result.groups[0].attemptedIds).toHaveLength(2)
  })

  it('acknowledges normalized creates after the server sets different timestamps', async () => {
    const id = generateId()
    const original = 1_700_000_000_000
    const normalized = original + 20
    const clock = jest.spyOn(Date, 'now').mockReturnValue(original)
    const submit = txRaw.getMockImplementation()
    if (submit === undefined) throw new Error('Expected session submission')
    txRaw.mockImplementationOnce(async (ctx, tx) => {
      clock.mockReturnValue(normalized)
      return await submit(ctx, tx)
    })

    const response = await post('normalized-create', { groups: [{ space: MEMBER, documents: [withId(id)] }, group()] })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      groups: [
        { status: 'acknowledged', ids: [id] },
        { status: 'acknowledged', ids: [expect.any(String)] }
      ]
    })
    expect((txRaw.mock.calls[0][1] as TxApplyIf).txes[0].modifiedOn).toBe(original)
    expect((await storage.load(operation, EXAMPLE_DOMAIN, [id]))[0].createdOn).toBe(normalized)
  })

  it('acknowledges a create whose document was changed before the readback', async () => {
    const id = generateId()
    const submit = txRaw.getMockImplementation()
    if (submit === undefined) throw new Error('Expected session submission')
    txRaw.mockImplementationOnce(async (ctx, tx) => {
      const outcome = await submit(ctx, tx)
      // The way a server trigger touches a new document.
      const update = spaces.createTxUpdateDoc(EXAMPLE, MEMBER, id, {}, false, 1)
      await storage.data.tx(operation, update)
      return outcome
    })
    const response = await post('changed-create', { groups: [{ space: MEMBER, documents: [withId(id)] }, group()] })
    expect(await response.json()).toEqual({
      groups: [
        { status: 'acknowledged', ids: [id] },
        { status: 'acknowledged', ids: [expect.any(String)] }
      ]
    })
    expect((await storage.load(operation, EXAMPLE_DOMAIN, [id]))[0].modifiedBy).toBe(core.account.System)
  })

  it('does not acknowledge an identical document created by another transaction', async () => {
    const id = generateId()
    jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
    hooks.skipIds.add(id)
    const submit = txRaw.getMockImplementation()
    if (submit === undefined) throw new Error('Expected session submission')
    txRaw.mockImplementationOnce(async (ctx, tx) => {
      const [create] = (tx as TxApplyIf).txes
      await storage.data.tx(operation, { ...create, _id: generateId() })
      return await submit(ctx, tx)
    })

    const response = await post('identical-create', { groups: [{ space: MEMBER, documents: [withId(id)] }, group()] })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      groups: [{ status: 'unknown', attemptedIds: [id] }, { status: 'not_attempted' }]
    })
    expect((await storage.load(operation, EXAMPLE_DOMAIN, [id]))[0].createdBy).toBe(account.primarySocialId)
    expect(txRaw).toHaveBeenCalledTimes(1)
  })

  it('reports a pre-write space permission denial and continues with the next valid group', async () => {
    const response = await post('restricted-create', { groups: [group(RESTRICTED), group()] })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      groups: [{ status: 'forbidden' }, { status: 'acknowledged', ids: [expect.any(String)] }]
    })
    expect(txRaw).toHaveBeenCalledTimes(2)
    expect(writes()).toHaveLength(1)
  })

  it('does not retain a receipt when the permission check is the only group', async () => {
    const key = 'denied-only'
    const denied = await post(key, { groups: [group(RESTRICTED)] })
    expect(denied.status).toBe(200)
    expect(await denied.json()).toEqual({ groups: [{ status: 'forbidden' }] })
    expect(writes()).toHaveLength(0)
    const accepted = await post(key, { groups: [group()] })
    expect(accepted.status).toBe(200)
    expect(await accepted.json()).toEqual({ groups: [{ status: 'acknowledged', ids: [expect.any(String)] }] })
  })

  it('reports a normalization rejection as invalid before attempting a write', async () => {
    const submit = txRaw.getMockImplementation()
    if (submit === undefined) throw new Error('Expected session submission')
    txRaw.mockImplementationOnce(async (ctx, tx) => {
      // The public payload is already validated. Fault the generated transaction to exercise the pipeline rejection.
      return await submit(ctx, Object.assign({}, tx, { meta: { invalid: undefined } }))
    })
    const response = await post('invalid-normalization', { groups: [group(), group()] })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      groups: [{ status: 'invalid' }, { status: 'acknowledged', ids: [expect.any(String)] }]
    })
    expect(txRaw).toHaveBeenCalledTimes(2)
    expect(writes()).toHaveLength(1)
  })

  it('does not acknowledge a competing create with the same class and space', async () => {
    const id = generateId()
    hooks.skipIds.add(id)
    txRaw.mockImplementationOnce(async (_ctx, tx) => {
      await seed(EXAMPLE, MEMBER, id)
      return {
        result: await head.tx(operation, [tx]),
        broadcastPromise: Promise.resolve(),
        asyncsPromise: undefined
      }
    })
    const response = await post('competing-create', { groups: [{ space: MEMBER, documents: [withId(id)] }] })
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result.groups).toEqual([{ status: 'unknown', attemptedIds: [id] }])
    expect((await storage.load(operation, EXAMPLE_DOMAIN, [id]))[0].createdBy).toBe(core.account.System)
    expect(txRaw).toHaveBeenCalledTimes(1)
  })

  it('reports unknown when storage readback rejects with a PlatformError', async () => {
    hooks.readError = new PlatformError(new Status(Severity.ERROR, platform.status.BadRequest, {}))
    const response = await post('readback-platform-error', { groups: [group(), group()] })
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result.groups[0].status).toBe('unknown')
    expect(result.groups[0].attemptedIds).toHaveLength(1)
    expect(result.groups[1]).toEqual({ status: 'not_attempted' })
    expect(writes()).toHaveLength(1)
    expect(txRaw).toHaveBeenCalledTimes(1)
  })

  it('rejects a configuration document before wrapping it in an apply transaction', async () => {
    const response = await post('guard', {
      groups: [{ space: MEMBER, documents: [{ class: PROTECTED_CLASS, attributes: {} }] }, group()]
    })
    expect(response.status).toBe(200)
    const { groups } = await response.json()
    expect(groups[0].status).toBe('invalid')
    expect(groups[1].status).toBe('acknowledged')
    expect(writes()).toHaveLength(1)
    expect(txRaw).toHaveBeenCalledTimes(1)
  })

  it('rejects a class that is not opted in for bulk create', async () => {
    const response = await post('plain-class', {
      groups: [{ space: MEMBER, documents: [{ class: PLAIN, attributes: {} }] }, group()]
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      groups: [{ status: 'invalid' }, { status: 'acknowledged', ids: [expect.any(String)] }]
    })
    expect(txRaw).toHaveBeenCalledTimes(1)
  })

  it('rejects an unknown class and continues with the next valid group', async () => {
    const response = await post('unknown-class', {
      groups: [{ space: MEMBER, documents: [{ class: UNKNOWN_CLASS, attributes: {} }] }, group()]
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      groups: [{ status: 'invalid' }, { status: 'acknowledged', ids: [expect.any(String)] }]
    })
    expect(txRaw).toHaveBeenCalledTimes(1)
  })

  it('rejects an interface and continues with the next valid group', async () => {
    const response = await post('interface-class', {
      groups: [
        { space: MEMBER, documents: [{ class: INTERFACE as unknown as Ref<Class<Doc>>, attributes: {} }] },
        group()
      ]
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      groups: [{ status: 'invalid' }, { status: 'acknowledged', ids: [expect.any(String)] }]
    })
    expect(txRaw).toHaveBeenCalledTimes(1)
  })

  it('lets a subclass inherit the bulk create opt-in', async () => {
    const response = await post('child-class', {
      groups: [{ space: MEMBER, documents: [withId(generateId(), CHILD)] }]
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ groups: [{ status: 'acknowledged', ids: [expect.any(String)] }] })
  })

  it('accepts only generateId-compatible client IDs and rejects duplicates', async () => {
    const id = generateId()
    const created = await post('client-id', {
      groups: [{ space: MEMBER, documents: [{ ...DOCUMENT, _id: id }] }]
    })
    expect(created.status).toBe(200)
    expect(await created.json()).toEqual({ groups: [{ status: 'acknowledged', ids: [id] }] })
    expect((writes()[0] as TxCreateDoc<Doc>).objectId).toBe(id)

    for (const [index, invalid] of ['not-an-id', '0123456789ABCDEF01234567', `${id}00`].entries()) {
      const response = await post(`invalid-id-${index}`, {
        groups: [{ space: MEMBER, documents: [{ ...DOCUMENT, _id: invalid }] }]
      })
      expect(response.status).toBe(400)
    }
    const duplicate = await post('duplicate-id', {
      groups: [
        {
          space: MEMBER,
          documents: [
            { ...DOCUMENT, _id: id },
            { ...DOCUMENT, _id: id }
          ]
        }
      ]
    })
    expect(duplicate.status).toBe(400)
    expect(writes()).toHaveLength(1)
  })

  it('reports an existing client ID as exists without submitting the group', async () => {
    const existing = generateId()
    const first = await post('existing-id', {
      groups: [{ space: MEMBER, documents: [{ ...DOCUMENT, _id: existing }] }]
    })
    expect(first.status).toBe(200)
    await first.json()

    const newId = generateId()
    const retry = await post('existing-id-without-receipt', {
      groups: [{ space: MEMBER, documents: [withId(newId), { ...DOCUMENT, _id: existing }] }]
    })
    expect(retry.status).toBe(200)
    expect(await retry.json()).toEqual({ groups: [{ status: 'exists' }] })
    expect(await storage.load(operation, EXAMPLE_DOMAIN, [newId])).toHaveLength(0)
    expect(writes()).toHaveLength(1)
    expect(txRaw).toHaveBeenCalledTimes(1)
  })

  it('reports a client ID used by another class of the same domain as exists', async () => {
    const id = generateId()
    await seed(SIBLING, MEMBER, id)
    const response = await post('sibling-id', { groups: [{ space: MEMBER, documents: [withId(id)] }] })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ groups: [{ status: 'exists' }] })
    expect(txRaw).not.toHaveBeenCalled()
  })

  it('does not disclose a client ID that is outside the read access of the account', async () => {
    const outside = [
      [EXAMPLE, 'hidden-id'],
      [SIBLING, 'hidden-sibling-id']
    ] as Array<[Ref<Class<Doc>>, string]>
    for (const [_class, key] of outside) {
      const id = generateId()
      await seed(_class, HIDDEN, id)
      const response = await post(key, { groups: [{ space: MEMBER, documents: [withId(id)] }] })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ groups: [{ status: 'unknown', attemptedIds: [id] }] })
    }
    expect(txRaw).not.toHaveBeenCalled()
  })

  it('does not retain receipts for hidden ID collisions without a write attempt', async () => {
    for (let index = 0; index < 17; index++) {
      const id = generateId()
      await seed(EXAMPLE, HIDDEN, id)
      const response = await post(`hidden-collision-${index}`, {
        groups: [{ space: MEMBER, documents: [withId(id)] }]
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ groups: [{ status: 'unknown', attemptedIds: [id] }] })
    }
    expect(txRaw).not.toHaveBeenCalled()

    const write = await post('after-hidden-collisions', { groups: [group()] })
    expect(write.status).toBe(200)
    expect((await write.json()).groups[0].status).toBe('acknowledged')
    expect(txRaw).toHaveBeenCalledTimes(1)
  })

  it('reports unknown for a PlatformError from a post-write trigger', async () => {
    txRaw.mockImplementationOnce(async (_ctx, tx) => {
      await head.tx(operation, [tx])
      throw new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))
    })
    const response = await post('post-write-platform-error', { groups: [group(), group()] })
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result.groups[0].status).toBe('unknown')
    expect(result.groups[0].attemptedIds).toHaveLength(1)
    expect(result.groups[1]).toEqual({ status: 'not_attempted' })
    expect(writes()).toHaveLength(1)
    expect(txRaw).toHaveBeenCalledTimes(1)
  })

  it('returns an invalid group without bypassing the document field restrictions', async () => {
    const response = await post('bad-field', {
      groups: [{ space: MEMBER, documents: [{ ...DOCUMENT, attributes: { space: HIDDEN } }] }, group()]
    })
    expect(response.status).toBe(200)
    const { groups } = await response.json()
    expect(groups[0]).toEqual({ status: 'invalid' })
    expect(groups[1].status).toBe('acknowledged')
    expect(txRaw).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a non-Bearer scheme', `Basic ${token}`],
    ['additional fields', `Bearer ${token} extra`]
  ])('rejects %s without writing', async (_name, authorization) => {
    const response = await postWithAuthorization('invalid-authorization', authorization)
    expect(response.status).toBe(401)
    expect(txRaw).not.toHaveBeenCalled()
    expect(writes()).toHaveLength(0)
  })

  it('rejects empty and missing Authorization headers without writing', async () => {
    for (const [key, authorization] of [
      ['empty-authorization', ''],
      ['missing-authorization', undefined]
    ] as Array<[string, string | undefined]>) {
      const response = await postWithAuthorization(key, authorization)
      expect(response.status).toBe(401)
    }
    expect(txRaw).not.toHaveBeenCalled()
    expect(writes()).toHaveLength(0)
  })

  it.each([1, 2, 5])('accepts Bearer authorization with %i separating space(s)', async (spaces) => {
    const response = await postWithAuthorization(
      `authorization-spacing-${spaces}`,
      `Bearer${' '.repeat(spaces)}${token}`
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ groups: [{ status: 'acknowledged', ids: [expect.any(String)] }] })
    expect(writes()).toHaveLength(1)
  })

  it('answers 401 instead of 500 when the Authorization header is missing on shared routes', async () => {
    const anonymous: { method: string, headers: Record<string, string>, body: string } = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    }
    const routes: Array<[string, typeof anonymous | undefined]> = [
      [`/ping/${WORKSPACE}`, undefined],
      [`/find-all/${WORKSPACE}?class=${EXAMPLE}`, undefined],
      [`/tx/${WORKSPACE}`, anonymous]
    ]
    for (const [route, init] of routes) {
      const response = await fetch(`${baseUrl}${route}`, init)
      expect(response.status).toBe(401)
      expect(await response.json()).toEqual({ message: 'Missing Authorization header' })
    }
  })

  it('rejects an oversized body and a read-only account', async () => {
    const oversized = await post('large', { groups: [], padding: 'x'.repeat(256 * 1024) })
    expect(oversized.status).toBe(413)
    account.role = AccountRole.ReadOnlyGuest
    const readOnly = await post('readonly', { groups: [group()] })
    expect(readOnly.status).toBe(403)
    expect(txRaw).not.toHaveBeenCalled()
  })
})
