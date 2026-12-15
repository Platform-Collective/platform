// SPDX-License-Identifier: EPL-2.0

import core, {
  AccountRole,
  type AccountUuid,
  type Class,
  type Doc,
  type DocumentQuery,
  type Domain,
  type FindResult,
  Hierarchy,
  type MeasureContext,
  MeasureMetricsContext,
  ModelDb,
  type PersonId,
  type Ref,
  type SessionData,
  type Space,
  systemAccountUuid,
  toFindResult,
  type Tx,
  TxFactory,
  TxProcessor,
  type WorkspaceUuid
} from '@hcengineering/core'
import {
  BaseMiddleware,
  createBroadcastEvent,
  withDatabaseReadControl,
  type PipelineContext
} from '@hcengineering/server-core'
import { BroadcastMiddleware } from '../broadcast'
import { SpaceSecurityMiddleware } from '../spaceSecurity'

const MEMBER = 'test:account:Member' as AccountUuid
const UNRELATED = 'test:account:Unrelated' as AccountUuid
const AUTHOR = 'test:person:Author' as PersonId
const SPACE = 'test:space:Private' as Ref<Space>
const TEST_DOC_CLASS = 'test:class:Document' as Ref<Class<TestDoc>>

interface TestDoc extends Doc {
  name: string
}

class SpaceStorage extends BaseMiddleware {
  constructor (
    context: PipelineContext,
    private readonly spaces: Space[]
  ) {
    super(context)
  }

  override async findAll<T extends Doc> (
    ctx: MeasureContext<SessionData>,
    _class: Ref<Class<T>>,
    _query: DocumentQuery<T>
  ): Promise<FindResult<T>> {
    return toFindResult((_class === core.class.Space ? this.spaces : []) as unknown as T[])
  }
}

async function setup (
  members: AccountUuid[],
  isPrivate = true,
  spaceClass: Ref<Class<Space>> = core.class.Space,
  otherSpaces: Space[] = []
): Promise<{
  ctx: MeasureContext<SessionData>
  security: SpaceSecurityMiddleware
  storage: SpaceStorage
  broadcast: BroadcastMiddleware
  send: jest.Mock
}> {
  const hierarchy = new Hierarchy()
  jest
    .spyOn(hierarchy, 'getAncestors')
    .mockImplementation((_class) => (_class === core.class.SystemSpace ? [_class, core.class.Space] : [_class]))
  jest
    .spyOn(hierarchy, 'isDerived')
    .mockImplementation(
      (_class, from) => _class === from || (_class === core.class.SystemSpace && from === core.class.Space)
    )
  jest.spyOn(hierarchy, 'getDomain').mockReturnValue('test' as ReturnType<Hierarchy['getDomain']>)
  const modelDb = new ModelDb(hierarchy)
  jest.spyOn(modelDb, 'findAllSync').mockReturnValue(toFindResult([]))
  const context: PipelineContext = {
    hierarchy,
    modelDb,
    workspace: { uuid: 'test-workspace' as WorkspaceUuid, url: 'test-workspace' },
    branding: null,
    contextVars: {}
  }
  const ctx = new MeasureMetricsContext('test', {}) as MeasureContext<SessionData>
  ctx.contextData = {
    broadcast: { txes: [], targets: {}, queue: [], sessions: {} },
    contextCache: new Map(),
    removedMap: new Map(),
    account: { uuid: MEMBER, role: AccountRole.User, primarySocialId: AUTHOR, socialIds: [AUTHOR], fullSocialIds: [] },
    service: 'test',
    sessionId: 'test-session',
    workspace: context.workspace,
    socialStringsToUsers: new Map()
  }
  const space = TxProcessor.createDoc2Doc(
    new TxFactory(AUTHOR).createTxCreateDoc(
      spaceClass,
      core.space.Space,
      { name: 'Private', description: '', private: isPrivate, archived: false, members },
      SPACE
    )
  )
  const storage = new SpaceStorage(context, [space, ...otherSpaces])
  const security = await SpaceSecurityMiddleware.create(false, ctx, context, storage)
  await security.tx(ctx, [])
  const send = jest.fn()
  const broadcast = new BroadcastMiddleware(context, security, { broadcast: send, broadcastSessions: jest.fn() })
  return { ctx, security, broadcast, storage, send }
}

function createTxes (isDerived: boolean, space = SPACE): Tx[] {
  const factory = new TxFactory(AUTHOR, isDerived)
  const create = factory.createTxCreateDoc(TEST_DOC_CLASS, space, { name: 'Original' })
  const update = factory.createTxUpdateDoc(TEST_DOC_CLASS, space, create.objectId, { name: 'Updated' })
  return [create, update]
}

describe('system space cache', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('restricts broadcasts when a removed system space identifier is reused for a private space', async () => {
    const { ctx, security, broadcast, send } = await setup([], false, core.class.SystemSpace)
    const factory = new TxFactory(AUTHOR)
    const remove = factory.createTxRemoveDoc(core.class.SystemSpace, core.space.Space, SPACE)
    const create = factory.createTxCreateDoc(
      core.class.Space,
      core.space.Space,
      { name: 'Private', description: '', private: true, archived: false, members: [UNRELATED] },
      SPACE
    )
    await security.tx(ctx, [remove, create])

    const txes = createTxes(false)
    ctx.contextData.broadcast.txes.push(...txes)
    await broadcast.handleBroadcast(ctx)

    expect(send).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenCalledWith(ctx, txes, UNRELATED, undefined)
    expect(send).toHaveBeenCalledWith(ctx, txes, systemAccountUuid, undefined)
    expect(send.mock.calls.some(([, , target]) => target === undefined || target === MEMBER)).toBe(false)
  })
})

describe.each([false, true])('space security broadcast (derived: %s)', (isDerived) => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each([{ members: [] }, { members: [MEMBER] }])(
    'restricts private-space creates and updates with members $members',
    async ({ members }) => {
      const { ctx, broadcast, send } = await setup(members)
      const txes = createTxes(isDerived)
      // Queue transactions that have not passed through the space-security tx handler.
      ctx.contextData.broadcast.txes.push(...txes)
      await broadcast.handleBroadcast(ctx)

      const expectedTargets = [...members, systemAccountUuid]
      for (const tx of txes) {
        expect(await ctx.contextData.broadcast.targets.spaceSec(tx)).toEqual({ target: expectedTargets })
      }
      expect(send).toHaveBeenCalledTimes(expectedTargets.length)
      for (const target of expectedTargets) {
        expect(send).toHaveBeenCalledWith(ctx, txes, target, undefined)
      }
      expect(send.mock.calls.some(([, , target]) => target === undefined || target === UNRELATED)).toBe(false)
    }
  )

  it('keeps private-space transactions out of unrestricted sends in a mixed batch', async () => {
    const { ctx, broadcast, send } = await setup([])
    const privateTxes = createTxes(isDerived)
    const publicTxes = createTxes(isDerived, core.space.Workspace)
    ctx.contextData.broadcast.txes.push(...publicTxes, ...privateTxes)
    await broadcast.handleBroadcast(ctx)
    expect(send).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenCalledWith(ctx, [...publicTxes, ...privateTxes], systemAccountUuid, undefined)
    expect(send).toHaveBeenCalledWith(ctx, publicTxes, undefined, [systemAccountUuid])
  })

  it('keeps unrestricted delivery for an empty public space', async () => {
    const { ctx, broadcast, send } = await setup([], false)
    const txes = createTxes(isDerived)
    ctx.contextData.broadcast.txes.push(...txes)
    await broadcast.handleBroadcast(ctx)
    expect(await ctx.contextData.broadcast.targets.spaceSec(txes[0])).toBeUndefined()
    expect(send).toHaveBeenCalledWith(ctx, txes, undefined, [])
  })

  it.each([core.space.Workspace, 'test:space:Unknown' as Ref<Space>])(
    'keeps unrestricted delivery for space %s',
    async (space) => {
      const { ctx, broadcast, send } = await setup([])
      const txes = createTxes(isDerived, space)
      ctx.contextData.broadcast.txes.push(...txes)
      await broadcast.handleBroadcast(ctx)
      expect(await ctx.contextData.broadcast.targets.spaceSec(txes[0])).toBeUndefined()
      expect(send).toHaveBeenCalledWith(ctx, txes, undefined, [])
    }
  )
})

it('retries normal space initialization when a bulk update invalidates an in-flight load', async () => {
  const { ctx, security, storage } = await setup([MEMBER])
  const invalidate = async (): Promise<void> => {
    ctx.contextData.broadcast.txes.push(createBroadcastEvent([core.class.Space]))
    await security.handleBroadcast(ctx)
    ctx.contextData.broadcast.txes.length = 0
  }
  await invalidate()
  const findAll = storage.findAll.bind(storage)
  const load = jest.spyOn(storage, 'findAll').mockImplementationOnce(async (ctx, objectClass, query) => {
    const snapshot = await findAll(ctx, objectClass, query)
    await invalidate()
    return snapshot
  })

  await security.init(ctx)
  await security.init(ctx)
  expect(load).toHaveBeenCalledTimes(2)
})

it('keeps the ordinary domain cache and applies an explicit bounded batch space filter', async () => {
  const hiddenSpace = 'test:space:Hidden' as Ref<Space>
  const hidden = TxProcessor.createDoc2Doc(
    new TxFactory(AUTHOR).createTxCreateDoc(
      core.class.Space,
      core.space.Space,
      { name: 'Hidden', description: '', private: true, archived: false, members: [UNRELATED] },
      hiddenSpace
    )
  )
  const { ctx, security, storage } = await setup([MEMBER], true, core.class.Space, [hidden])
  const domain = 'test' as Domain
  let complete: (result: Map<Ref<Space>, number>) => void = () => {}
  const pending = new Promise<Map<Ref<Space>, number>>((resolve) => {
    complete = resolve
  })
  const groupBy = jest.spyOn(storage, 'groupBy').mockImplementationOnce(async () => await pending)
  const findAll = jest.spyOn(storage, 'findAll')
  const ordinary = security.getDomainSpaces(ctx, domain)
  try {
    await withDatabaseReadControl(
      {
        signal: new AbortController().signal,
        takeAttempt: () => 1000,
        timeout (): never {
          throw new Error('Read timed out')
        }
      },
      async () => await security.findAll(ctx, TEST_DOC_CLASS, {}, { limit: 1 })
    )
    expect(groupBy).toHaveBeenCalledTimes(1)
    // The bounded read filters by the member's spaces and never widens to a private space it cannot see.
    const filter = findAll.mock.calls.at(-1)?.[2] as { space: { $in: Ref<Space>[] } }
    expect(filter.space.$in).toContain(SPACE)
    expect(filter.space.$in).not.toContain(hiddenSpace)
  } finally {
    complete(
      new Map([
        [SPACE, 1],
        [hiddenSpace, 1]
      ])
    )
  }
  const spaces = await ordinary
  expect(spaces).toEqual(new Set([SPACE, hiddenSpace]))
  // The ordinary path caches the settled set; the bounded read did not replace it.
  expect(await security.getDomainSpaces(ctx, domain)).toBe(spaces)
  expect(groupBy).toHaveBeenCalledTimes(1)
})
