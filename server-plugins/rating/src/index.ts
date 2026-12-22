//
// Copyright © 2020, 2021 Anticrm Platform Contributors.
// Copyright © 2021, 2022 Hardcore Engineering Inc.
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
  clone,
  systemAccountUuid,
  TxProcessor,
  type Doc,
  type MeasureContext,
  type Ref,
  type SessionData,
  type Tx,
  type TxCreateDoc,
  type TxCUD,
  type TxUpdateDoc
} from '@hcengineering/core'
import platform, { PlatformError, plugin, Severity, Status, type Plugin } from '@hcengineering/platform'
import rating, { ReactionKind, type DocReaction } from '@hcengineering/rating'
import {
  BaseMiddleware,
  type Middleware,
  type PipelineContext,
  type TxMiddlewareResult
} from '@hcengineering/server-core'

/**
 * @public
 */
export const serverRatingId = 'server-rating' as Plugin

/**
 * Reactions as they will be after the already checked part of a batch, null for removed ones.
 */
type PendingReactions = Map<Ref<DocReaction>, DocReaction | null>

/**
 * Protects calculated ratings and keeps reactions unique per person.
 *
 * A person may have one reaction of each kind on a document, and one of each emoji. Only the
 * person who added a reaction may change or remove it. The system account is not restricted.
 *
 * @public
 */
export class RatingMiddleware extends BaseMiddleware {
  static async create (ctx: MeasureContext, context: PipelineContext, next?: Middleware): Promise<Middleware> {
    return new RatingMiddleware(context, next)
  }

  async tx (ctx: MeasureContext<SessionData>, tx: Tx[]): Promise<TxMiddlewareResult> {
    const pending: PendingReactions = new Map()
    for (const t of tx) {
      if (TxProcessor.isExtendsCUD(t._class)) {
        const cud = t as TxCUD<Doc>

        if (cud.objectClass === rating.class.DocRating || cud.objectClass === rating.class.PersonRating) {
          throw new Error('Direct modifications of ratings are not allowed.')
        }
        if (cud.objectClass === rating.class.DocReaction) {
          await this.validateReaction(ctx, cud as TxCUD<DocReaction>, pending)
        }
      }
    }
    return await this.provideTx(ctx, tx)
  }

  private async validateReaction (
    ctx: MeasureContext<SessionData>,
    cud: TxCUD<DocReaction>,
    pending: PendingReactions
  ): Promise<void> {
    if (cud._class === core.class.TxCreateDoc) {
      const reaction = TxProcessor.createDoc2Doc(cud as TxCreateDoc<DocReaction>)
      this.checkOwn(ctx, reaction)
      await this.checkUnique(ctx, reaction, pending)
      pending.set(reaction._id, reaction)
      return
    }

    const current = await this.findReaction(ctx, cud.objectId, pending)
    if (current !== undefined) {
      this.checkOwn(ctx, current)
    }
    if (cud._class === core.class.TxUpdateDoc) {
      const updated = this.validateReactionUpdate(cud as TxUpdateDoc<DocReaction>, current)
      this.checkOwn(ctx, updated)
      // Existing duplicates stay editable, only a change into a duplicate is rejected.
      if (current === undefined || !isSameReaction(current, updated)) {
        await this.checkUnique(ctx, updated, pending)
      }
      pending.set(updated._id, updated)
    } else if (cud._class === core.class.TxRemoveDoc) {
      // No error for a missing reaction, it is already removed.
      pending.set(cud.objectId, null)
    }
  }

  private validateReactionUpdate (upd: TxUpdateDoc<DocReaction>, current: DocReaction | undefined): DocReaction {
    if (upd.operations.reactionType !== undefined) {
      throw new Error('Modifications of reaction type are not allowed.')
    }
    if (current === undefined) {
      throw new Error('Reaction not found.')
    }
    if (upd.operations.value === undefined || upd.operations.value < 0 || upd.operations.value > 10) {
      throw new Error('Reaction value modification is required.')
    }
    return TxProcessor.updateDoc2Doc(clone(current), upd)
  }

  private async findReaction (
    ctx: MeasureContext<SessionData>,
    _id: Ref<DocReaction>,
    pending: PendingReactions
  ): Promise<DocReaction | undefined> {
    const changed = pending.get(_id)
    if (changed !== undefined) return changed ?? undefined
    return (await this.provideFindAll(ctx, rating.class.DocReaction, { _id }, { limit: 1 })).shift()
  }

  private async checkUnique (
    ctx: MeasureContext<SessionData>,
    reaction: DocReaction,
    pending: PendingReactions
  ): Promise<void> {
    if (isSystem(ctx)) return
    const stored = await this.provideFindAll(ctx, rating.class.DocReaction, {
      attachedTo: reaction.attachedTo,
      attachedToClass: reaction.attachedToClass
    })
    // The batch overrides the stored state, so a removed reaction can be added again.
    const others = [...stored.filter((it) => !pending.has(it._id)), ...pending.values()]
    if (
      others.some((it) => it !== null && it._id !== reaction._id && isSameReaction(it, reaction) && isOwn(ctx, it))
    ) {
      throw new Error('Duplicate reaction is not allowed.')
    }
  }

  private checkOwn (ctx: MeasureContext<SessionData>, reaction: DocReaction): void {
    if (!isSystem(ctx) && !isOwn(ctx, reaction)) {
      throw new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))
    }
  }
}

function isSystem (ctx: MeasureContext<SessionData>): boolean {
  return ctx.contextData.account.uuid === systemAccountUuid
}

/**
 * A person can act with any of their social ids. Older reactions may have no createdBy.
 */
function isOwn (ctx: MeasureContext<SessionData>, reaction: DocReaction): boolean {
  return ctx.contextData.account.socialIds.includes(reaction.createdBy ?? reaction.modifiedBy)
}

/**
 * Same kind on the same document. The value is not compared: it is 0 for every emoji, and a star is
 * switched on and off by its value.
 */
function isSameReaction (a: DocReaction, b: DocReaction): boolean {
  return (
    a.attachedTo === b.attachedTo &&
    a.attachedToClass === b.attachedToClass &&
    a.reactionType === b.reactionType &&
    (a.reactionType !== ReactionKind.Emoji || a.emoji === b.emoji)
  )
}

/**
 * @public
 */
export default plugin(serverRatingId, {})
