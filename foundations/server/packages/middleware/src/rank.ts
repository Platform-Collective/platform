//
// Copyright © 2025 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

import core, {
  type MeasureContext,
  type Tx,
  type SessionData,
  type TxCreateDoc,
  type TxApplyIf,
  type Doc,
  type Rank,
  type TxMixin,
  type TypeRank,
  SortingOrder
} from '@hcengineering/core'
import { makeRank } from '@hcengineering/rank'
import {
  type Middleware,
  type TxMiddlewareResult,
  type PipelineContext,
  BaseMiddleware
} from '@hcengineering/server-core'

/**
 * Special value to indicate that rank should be auto-generated
 * @public
 */
export const RANK_AUTO = '' as Rank

/**
 * Ranks already placed within one `tx` call, keyed by class, space and rank attribute.
 * `edge` is the last (pos 'end') or first (pos 'start') rank seen in the batch, and
 * `queried` tells whether the stored edge rank has already been taken into account.
 */
interface BatchRank {
  edge?: Rank
  queried: boolean
}

export class RankMiddleware extends BaseMiddleware implements Middleware {
  private constructor (context: PipelineContext, next?: Middleware) {
    super(context, next)
  }

  static async create (
    ctx: MeasureContext,
    context: PipelineContext,
    next: Middleware | undefined
  ): Promise<RankMiddleware> {
    return new RankMiddleware(context, next)
  }

  async tx (ctx: MeasureContext<SessionData>, txes: Tx[]): Promise<TxMiddlewareResult> {
    // Nothing in this call is stored before all ranks are assigned, so ranks placed
    // earlier in the same call must be taken into account to keep them distinct.
    const batch = new Map<string, BatchRank>()
    for (const tx of txes) {
      await this.processTx(ctx, tx, batch)
    }

    return await this.provideTx(ctx, txes)
  }

  private async processTx (ctx: MeasureContext<SessionData>, tx: Tx, batch: Map<string, BatchRank>): Promise<void> {
    if (tx._class === core.class.TxCreateDoc) {
      await this.setRank(ctx, tx as TxCreateDoc<Doc>, batch)
    } else if (tx._class === core.class.TxApplyIf) {
      const applyTx = tx as TxApplyIf
      for (const atx of applyTx.txes) {
        await this.processTx(ctx, atx, batch)
      }
    }
  }

  private async setRank (
    ctx: MeasureContext<SessionData>,
    tx: TxCreateDoc<Doc> | TxMixin<Doc, Doc>,
    batch: Map<string, BatchRank>
  ): Promise<void> {
    const attributes =
      tx._class === core.class.TxCreateDoc
        ? this.context.hierarchy.getAllAttributes(tx.objectClass)
        : this.context.hierarchy.getOwnAttributes((tx as TxMixin<Doc, Doc>).mixin)

    for (const attr of attributes) {
      if (attr[1].type._class === core.class.TypeRank) {
        const rankAttr = attr[1].name
        const typeRank = attr[1].type as TypeRank
        const pos = typeRank.pos ?? 'end'
        const key = `${tx.objectClass}/${tx.objectSpace}/${rankAttr}`
        const placed = batch.get(key) ?? { queried: false }
        batch.set(key, placed)

        const rank = (tx.attributes as any)[rankAttr]
        if (rank !== undefined && rank !== RANK_AUTO) {
          placed.edge = pickEdge(pos, placed.edge, rank)
          continue
        }

        if (!placed.queried) {
          // Query for either the first (Beginning) or last (End) stored document
          const sortOrder = pos === 'end' ? SortingOrder.Descending : SortingOrder.Ascending
          const existingDoc = await this.provideFindAll(
            ctx,
            tx.objectClass,
            { space: tx.objectSpace },
            {
              sort: { [rankAttr]: sortOrder },
              projection: { [rankAttr]: 1 },
              limit: 1
            }
          )
          const storedRank = existingDoc.length > 0 ? (existingDoc[0] as any)[rankAttr] : undefined
          placed.edge = pickEdge(pos, placed.edge, storedRank)
          placed.queried = true
        }

        const lastRank = placed.edge
        const newRank = pos === 'end' ? makeRank(lastRank, undefined) : makeRank(undefined, lastRank)
        placed.edge = newRank

        ;(tx.attributes as any)[rankAttr] = newRank
      }
    }
  }
}

/** Returns the later (pos 'end') or earlier (pos 'start') of two ranks, ignoring empty ones. */
function pickEdge (pos: 'start' | 'end', current: Rank | undefined, candidate: Rank | undefined): Rank | undefined {
  if (candidate === undefined || candidate === RANK_AUTO) return current
  if (current === undefined) return candidate
  if (pos === 'end') return candidate > current ? candidate : current
  return candidate < current ? candidate : current
}
