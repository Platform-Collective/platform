// SPDX-License-Identifier: EPL-2.0

import core, {
  type Class,
  type Doc,
  type MeasureContext,
  type Ref,
  type SessionData,
  type Tx,
  type TxCreateDoc,
  type TxRemoveDoc
} from '@hcengineering/core'
import {
  BaseMiddleware,
  type Middleware,
  type PipelineContext,
  type TxMiddlewareResult
} from '@hcengineering/server-core'
import tracker, { issueDependencyCollection, type IssueRelation } from '@hcengineering/tracker'

export interface StoredIssueRelation {
  _id: Ref<IssueRelation>
  attachedTo: Ref<Doc>
  attachedToClass: Ref<Class<Doc>>
  collection: string
}

export type FindStoredIssueRelations = (ids: Array<Ref<IssueRelation>>) => Promise<StoredIssueRelation[]>

function rewriteLegacyCreate (createTx: TxCreateDoc<IssueRelation>): void {
  if (createTx.objectClass !== tracker.class.IssueRelation || createTx.collection !== 'relations') {
    return
  }
  createTx.collection = issueDependencyCollection
  const attrs = createTx.attributes as Partial<IssueRelation> | undefined
  if (attrs?.collection === 'relations') {
    attrs.collection = issueDependencyCollection
  }
}

export function rewriteLegacyIssueRelationCreates (txes: Tx[]): void {
  for (const tx of txes) {
    if (tx._class !== core.class.TxCreateDoc) continue
    rewriteLegacyCreate(tx as TxCreateDoc<IssueRelation>)
  }
}

export async function normalizeIssueRelationTxes (
  txes: Tx[],
  findStoredRelations: FindStoredIssueRelations
): Promise<void> {
  const removeIds = new Set<Ref<IssueRelation>>()
  for (const tx of txes) {
    if (tx._class !== core.class.TxRemoveDoc) continue
    const removeTx = tx as TxRemoveDoc<IssueRelation>
    if (removeTx.objectClass === tracker.class.IssueRelation) {
      removeIds.add(removeTx.objectId)
    }
  }

  const known = new Map<Ref<IssueRelation>, StoredIssueRelation>()
  if (removeIds.size > 0) {
    const stored = await findStoredRelations([...removeIds])
    for (const rel of stored) {
      known.set(rel._id, rel)
    }
  }

  for (const tx of txes) {
    if (tx._class === core.class.TxCreateDoc) {
      const createTx = tx as TxCreateDoc<IssueRelation>
      if (createTx.objectClass !== tracker.class.IssueRelation) continue
      rewriteLegacyCreate(createTx)
      if (
        createTx.attachedTo !== undefined &&
        createTx.attachedToClass !== undefined &&
        createTx.collection !== undefined
      ) {
        known.set(createTx.objectId, {
          _id: createTx.objectId,
          attachedTo: createTx.attachedTo,
          attachedToClass: createTx.attachedToClass,
          collection: createTx.collection
        })
      }
      continue
    }

    if (tx._class === core.class.TxRemoveDoc) {
      const removeTx = tx as TxRemoveDoc<IssueRelation>
      if (removeTx.objectClass !== tracker.class.IssueRelation) continue
      const stored = known.get(removeTx.objectId)
      if (stored === undefined) continue
      if (stored.collection === 'relations') {
        delete removeTx.attachedTo
        delete removeTx.attachedToClass
        delete removeTx.collection
        continue
      }
      if (
        stored.attachedTo !== undefined &&
        stored.attachedToClass !== undefined &&
        stored.collection !== undefined
      ) {
        removeTx.attachedTo = stored.attachedTo
        removeTx.attachedToClass = stored.attachedToClass
        removeTx.collection = stored.collection
      }
    }
  }
}

/** Normalize legacy relation creates and removal collection metadata before storage and counters. */
export class IssueRelationMiddleware extends BaseMiddleware implements Middleware {
  static async create (
    ctx: MeasureContext,
    context: PipelineContext,
    next?: Middleware
  ): Promise<IssueRelationMiddleware> {
    return new IssueRelationMiddleware(context, next)
  }

  private async findStoredRelations (
    ctx: MeasureContext<SessionData>,
    ids: Array<Ref<IssueRelation>>
  ): Promise<StoredIssueRelation[]> {
    const domain = this.context.hierarchy.findDomain(tracker.class.IssueRelation)
    if (this.context.lowLevelStorage !== undefined && domain !== undefined) {
      const docs = await this.context.lowLevelStorage.load(ctx, domain, ids)
      return docs.filter((doc): doc is IssueRelation => doc._class === tracker.class.IssueRelation)
    }
    return await this.provideFindAll(ctx, tracker.class.IssueRelation, { _id: { $in: ids } }, { showArchived: true })
  }

  async tx (ctx: MeasureContext<SessionData>, txes: Tx[]): Promise<TxMiddlewareResult> {
    await normalizeIssueRelationTxes(txes, async (ids) => await this.findStoredRelations(ctx, ids))
    return await this.provideTx(ctx, txes)
  }
}
