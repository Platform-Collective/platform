// SPDX-License-Identifier: EPL-2.0

import core, {
  type AnyAttribute,
  type Class,
  type Doc,
  type DocumentQuery,
  type FindOptions,
  type FindResult,
  Hierarchy,
  type MeasureContext,
  MeasureMetricsContext,
  ModelDb,
  type Rank,
  type Ref,
  type SessionData,
  type Space,
  systemAccount,
  toFindResult,
  type Tx,
  type TxCreateDoc,
  TxFactory,
  type TypeRank,
  type WorkspaceUuid
} from '@hcengineering/core'
import { BaseMiddleware, type PipelineContext, type TxMiddlewareResult } from '@hcengineering/server-core'
import { RANK_AUTO, RankMiddleware } from '../rank'

interface RankedDoc extends Doc {
  rank: Rank
}

const rankedClass = 'test:class:RankedDoc' as Ref<Class<RankedDoc>>
const space = 'test:space:Project' as Ref<Space>
const otherSpace = 'test:space:Other' as Ref<Space>

async function setup (pos: 'start' | 'end' = 'end'): Promise<{
  middleware: RankMiddleware
  ctx: MeasureContext<SessionData>
  factory: TxFactory
  stored: RankedDoc[]
}> {
  const stored: RankedDoc[] = []
  const hierarchy = new Hierarchy()
  const context: PipelineContext = {
    hierarchy,
    modelDb: new ModelDb(hierarchy),
    workspace: { uuid: 'test-workspace' as WorkspaceUuid, url: 'test-workspace' },
    branding: null,
    contextVars: {}
  }
  const rankAttribute = {
    name: 'rank',
    type: { _class: core.class.TypeRank, pos } as unknown as TypeRank
  } as unknown as AnyAttribute
  jest.spyOn(hierarchy, 'getAllAttributes').mockReturnValue(new Map([['rank', rankAttribute]]))

  // Mocked storage: stores created documents and answers the "first/last rank" query.
  const next = new (class extends BaseMiddleware {
    constructor () {
      super(context)
    }

    override async findAll<T extends Doc>(
      _ctx: MeasureContext,
      _class: Ref<Class<T>>,
      query: DocumentQuery<T>,
      options?: FindOptions<T>
    ): Promise<FindResult<T>> {
      const docs = stored
        .filter((doc) => doc._class === _class && doc.space === (query as any).space)
        .sort((a, b) => a.rank.localeCompare(b.rank))
      const descending = (options?.sort as any)?.rank === -1
      if (descending) docs.reverse()
      return toFindResult(docs.slice(0, options?.limit ?? docs.length) as unknown as T[])
    }

    override async tx (_ctx: MeasureContext<SessionData>, txes: Tx[]): Promise<TxMiddlewareResult> {
      const store = (tx: Tx): void => {
        if (tx._class === core.class.TxCreateDoc) {
          const create = tx as TxCreateDoc<RankedDoc>
          stored.push({
            _id: create.objectId,
            _class: create.objectClass,
            space: create.objectSpace,
            modifiedOn: create.modifiedOn,
            modifiedBy: create.modifiedBy,
            rank: create.attributes.rank
          })
        } else if (tx._class === core.class.TxApplyIf) {
          for (const nested of (tx as any).txes as Tx[]) store(nested)
        }
      }
      for (const tx of txes) store(tx)
      return {}
    }
  })()
  const sessionData: SessionData = {
    broadcast: { txes: [], targets: {}, queue: [], sessions: {} },
    contextCache: new Map(),
    removedMap: new Map(),
    account: systemAccount,
    service: 'test',
    sessionId: 'test-session',
    workspace: context.workspace,
    socialStringsToUsers: new Map()
  }
  const ctx = Object.assign(new MeasureMetricsContext('test', {}), { contextData: sessionData })
  const middleware = await RankMiddleware.create(ctx, context, next)
  return { middleware, ctx, factory: new TxFactory(core.account.System), stored }
}

function create (factory: TxFactory, target: Ref<Space> = space, rank: Rank = RANK_AUTO): TxCreateDoc<RankedDoc> {
  return factory.createTxCreateDoc(rankedClass, target, { rank })
}

function ranks (txes: Array<TxCreateDoc<RankedDoc>>): Rank[] {
  return txes.map((tx) => tx.attributes.rank)
}

function expectStrictlyIncreasing (values: Rank[]): void {
  for (let i = 1; i < values.length; i++) {
    expect(values[i - 1] < values[i]).toBe(true)
  }
}

describe('RankMiddleware', () => {
  it('assigns increasing ranks to creates sent one by one', async () => {
    const { middleware, ctx, factory } = await setup()
    const txes = [create(factory), create(factory), create(factory)]
    for (const tx of txes) {
      await middleware.tx(ctx, [tx])
    }

    expect(new Set(ranks(txes)).size).toBe(3)
    expectStrictlyIncreasing(ranks(txes))
  })

  it('assigns distinct increasing ranks to creates batched in one TxApplyIf', async () => {
    const { middleware, ctx, factory, stored } = await setup()
    const existing = create(factory)
    await middleware.tx(ctx, [existing])

    const txes = [create(factory), create(factory), create(factory)]
    const apply = factory.createTxApplyIf(core.space.Tx, undefined, [], [], txes, undefined)
    await middleware.tx(ctx, [apply])

    const batchRanks = ranks(txes)
    expect(new Set(batchRanks).size).toBe(3)
    expectStrictlyIncreasing([existing.attributes.rank, ...batchRanks])
    expect(stored).toHaveLength(4)
  })

  it('assigns distinct ranks to several creates passed in one call', async () => {
    const { middleware, ctx, factory } = await setup()
    const txes = [create(factory), create(factory), create(factory)]
    await middleware.tx(ctx, txes)

    expectStrictlyIncreasing(ranks(txes))
  })

  it('keeps separate sequences per space and places auto ranks after explicit ones in the batch', async () => {
    const { middleware, ctx, factory } = await setup()
    const first = create(factory)
    const other = create(factory, otherSpace)
    const explicit = create(factory, space, '0|y00000:' as Rank)
    const after = create(factory)
    const apply = factory.createTxApplyIf(core.space.Tx, undefined, [], [], [first, other, explicit, after], undefined)
    await middleware.tx(ctx, [apply])

    expect(other.attributes.rank).toBe(first.attributes.rank)
    expect(explicit.attributes.rank).toBe('0|y00000:')
    expectStrictlyIncreasing([first.attributes.rank, explicit.attributes.rank, after.attributes.rank])
  })

  it('places batched creates at the beginning in reverse order for start ranks, like one by one', async () => {
    const { middleware, ctx, factory } = await setup('start')
    const txes = [create(factory), create(factory), create(factory)]
    const apply = factory.createTxApplyIf(core.space.Tx, undefined, [], [], txes, undefined)
    await middleware.tx(ctx, [apply])

    expect(new Set(ranks(txes)).size).toBe(3)
    expectStrictlyIncreasing(ranks(txes).reverse())
  })
})
