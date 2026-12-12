// SPDX-License-Identifier: EPL-2.0

import core, {
  MeasureMetricsContext,
  TxFactory,
  TxProcessor,
  type Data,
  type Doc,
  type Domain,
  type MeasureContext,
  type Ref,
  type SessionData,
  type Space,
  type Tx,
  type TxCreateDoc,
  type TxRemoveDoc
} from '@hcengineering/core'
import { type Middleware, type PipelineContext } from '@hcengineering/server-core'
import tracker, { type Issue, type IssueRelation } from '@hcengineering/tracker'
import { IssueRelationMiddleware, rewriteLegacyIssueRelationCreates } from '../issueRelation'

const factory = new TxFactory(core.account.System)
const space = 'project' as Ref<Space>
const source = 'source' as Ref<Issue>

function createRelation(collection: 'relations' | 'dependencies', id?: Ref<IssueRelation>): TxCreateDoc<IssueRelation> {
  const attributes: Data<IssueRelation> = {
    attachedTo: source,
    attachedToClass: tracker.class.Issue,
    collection,
    target: 'target' as Ref<Issue>,
    kind: 'finish-to-start',
    lag: 0
  }
  const createTx = factory.createTxCreateDoc<IssueRelation>(tracker.class.IssueRelation, space, attributes, id)
  return factory.createTxCollectionCUD(
    tracker.class.Issue,
    source,
    space,
    collection,
    createTx
  ) as TxCreateDoc<IssueRelation>
}

function removeRelation(
  collection: 'relations' | 'dependencies',
  id: Ref<IssueRelation>,
  attachedTo: Ref<Issue> = source
): TxRemoveDoc<IssueRelation> {
  const removeTx = factory.createTxRemoveDoc<IssueRelation>(tracker.class.IssueRelation, space, id)
  return factory.createTxCollectionCUD<Issue, IssueRelation>(
    tracker.class.Issue,
    attachedTo,
    space,
    collection,
    removeTx
  ) as TxRemoveDoc<IssueRelation>
}

function run(txes: Tx[]): Tx[] {
  rewriteLegacyIssueRelationCreates(txes)
  return txes
}

async function createMiddlewareHarness(initial: IssueRelation[] = []): Promise<{
  middleware: IssueRelationMiddleware
  ctx: MeasureContext<SessionData>
  stored: Map<Ref<IssueRelation>, IssueRelation>
  forwarded: Tx[][]
}> {
  const stored = new Map<Ref<IssueRelation>, IssueRelation>(initial.map((rel) => [rel._id, rel]))
  const forwarded: Tx[][] = []
  const ctx = new MeasureMetricsContext('test', {}) as MeasureContext<SessionData>
  const context = {
    hierarchy: {
      findDomain: (clazz: unknown) => {
        if (clazz === tracker.class.IssueRelation) return 'tracker' as Domain
        return undefined
      }
    },
    lowLevelStorage: {
      load: async (_ctx: MeasureContext, _domain: Domain, ids: Array<Ref<Doc>>) =>
        ids.map((id) => stored.get(id as Ref<IssueRelation>)).filter((doc): doc is IssueRelation => doc !== undefined)
    }
  } as unknown as PipelineContext
  const next = {
    tx: async (_ctx: MeasureContext<SessionData>, txes: Tx[]) => {
      forwarded.push(txes)
      for (const tx of txes) {
        if (tx._class === core.class.TxCreateDoc) {
          const createTx = tx as TxCreateDoc<IssueRelation>
          if (createTx.objectClass === tracker.class.IssueRelation) {
            stored.set(createTx.objectId, TxProcessor.createDoc2Doc(createTx))
          }
        } else if (tx._class === core.class.TxRemoveDoc) {
          const removeTx = tx as TxRemoveDoc<IssueRelation>
          if (removeTx.objectClass === tracker.class.IssueRelation) {
            stored.delete(removeTx.objectId)
          }
        }
      }
      return {}
    },
    findAll: async (_ctx: MeasureContext, _class: unknown, query: { _id?: { $in?: Array<Ref<IssueRelation>> } }) => {
      const ids = query._id?.$in ?? []
      return ids.map((id) => stored.get(id)).filter((doc): doc is IssueRelation => doc !== undefined)
    }
  } as unknown as Middleware
  const middleware = await IssueRelationMiddleware.create(ctx, context, next)
  return { middleware, ctx, stored, forwarded }
}

describe('rewriteLegacyIssueRelationCreates', () => {
  it('rewrites legacy creates to the dependency collection', () => {
    const tx = createRelation('relations')
    run([tx])
    expect(tx.collection).toBe('dependencies')
  })

  it('leaves current creates and other transaction types unchanged', () => {
    const current = createRelation('dependencies')
    const update = factory.createTxUpdateDoc(tracker.class.IssueRelation, space, current.objectId, { lag: 1 })
    run([current, update])
    expect(current.collection).toBe('dependencies')
    expect(update.collection).toBeUndefined()
  })
})

describe('IssueRelationMiddleware', () => {
  it('resolves legacy undo removals from the stored dependency edge after a rewritten legacy create', async () => {
    const { middleware, ctx, stored } = await createMiddlewareHarness()
    const edgeId = 'legacy-undo-edge' as Ref<IssueRelation>

    const createTx = createRelation('relations', edgeId)
    await middleware.tx(ctx, [createTx])
    expect(createTx.collection).toBe('dependencies')
    expect(stored.get(edgeId)?.collection).toBe('dependencies')

    const undoRemoveTx = removeRelation('relations', edgeId)
    await middleware.tx(ctx, [undoRemoveTx])
    expect(undoRemoveTx.collection).toBe('dependencies')
    expect(undoRemoveTx.attachedTo).toBe(source)
    expect(undoRemoveTx.attachedToClass).toBe(tracker.class.Issue)
    expect(stored.has(edgeId)).toBe(false)
  })

  it('resolves migrated removals and leaves unmigrated legacy removals without collection metadata', async () => {
    const base = {
      space,
      _class: tracker.class.IssueRelation,
      attachedTo: source,
      attachedToClass: tracker.class.Issue,
      target: 'target' as Ref<Issue>,
      kind: 'finish-to-start' as const,
      lag: 0,
      modifiedBy: core.account.System,
      modifiedOn: 1
    }
    const migrated: IssueRelation = { ...base, _id: 'migrated' as Ref<IssueRelation>, collection: 'dependencies' }
    const unmigrated: IssueRelation = { ...base, _id: 'unmigrated' as Ref<IssueRelation>, collection: 'relations' }
    const { middleware, ctx } = await createMiddlewareHarness([migrated, unmigrated])

    const bareRemove = factory.createTxRemoveDoc<IssueRelation>(tracker.class.IssueRelation, space, migrated._id)
    const legacyRemove = removeRelation('relations', unmigrated._id)
    await middleware.tx(ctx, [bareRemove, legacyRemove])

    expect(bareRemove.attachedTo).toBe(source)
    expect(bareRemove.attachedToClass).toBe(tracker.class.Issue)
    expect(bareRemove.collection).toBe('dependencies')
    expect(legacyRemove.attachedTo).toBeUndefined()
    expect(legacyRemove.attachedToClass).toBeUndefined()
    expect(legacyRemove.collection).toBeUndefined()
  })

  it('resolves a legacy create followed by a legacy remove in the same batch', async () => {
    const { middleware, ctx } = await createMiddlewareHarness()
    const edgeId = 'same-batch-edge' as Ref<IssueRelation>
    const createTx = createRelation('relations', edgeId)
    const removeTx = removeRelation('relations', edgeId)

    await middleware.tx(ctx, [createTx, removeTx])

    expect(createTx.collection).toBe('dependencies')
    expect(removeTx.collection).toBe('dependencies')
  })
})
