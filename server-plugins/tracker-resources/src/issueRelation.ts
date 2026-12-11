// SPDX-License-Identifier: EPL-2.0

import core, { type MeasureContext, type SessionData, type Tx, type TxCreateDoc } from '@hcengineering/core'
import {
  BaseMiddleware,
  type Middleware,
  type PipelineContext,
  type TxMiddlewareResult
} from '@hcengineering/server-core'
import tracker, { issueDependencyCollection, type IssueRelation } from '@hcengineering/tracker'

export function rewriteLegacyIssueRelationCreates (txes: Tx[]): void {
  for (const tx of txes) {
    if (tx._class !== core.class.TxCreateDoc) continue
    const createTx = tx as TxCreateDoc<IssueRelation>
    if (createTx.objectClass === tracker.class.IssueRelation && createTx.collection === 'relations') {
      createTx.collection = issueDependencyCollection
    }
  }
}

/** Rewrite legacy relation creates before storage and collection counters process them. */
export class IssueRelationMiddleware extends BaseMiddleware implements Middleware {
  static async create (
    ctx: MeasureContext,
    context: PipelineContext,
    next?: Middleware
  ): Promise<IssueRelationMiddleware> {
    return new IssueRelationMiddleware(context, next)
  }

  async tx (ctx: MeasureContext<SessionData>, txes: Tx[]): Promise<TxMiddlewareResult> {
    rewriteLegacyIssueRelationCreates(txes)
    return await this.provideTx(ctx, txes)
  }
}
