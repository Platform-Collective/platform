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
  type Ref,
  type TxCreateDoc,
  type TxCUD,
  type TxUpdateDoc
} from '@hcengineering/core'
import platform, {
  PlatformError,
  plugin,
  Severity,
  Status,
  unknownStatus,
  type Plugin,
  type Resource
} from '@hcengineering/platform'
import rating, { ReactionKind, type DocReaction } from '@hcengineering/rating'
import type { TxValidatorControl, TxValidatorFunc } from '@hcengineering/server-core'

/**
 * @public
 */
export const serverRatingId = 'server-rating' as Plugin

function reject (message: string): never {
  throw new PlatformError(unknownStatus(message))
}

/**
 * Reactions as they will be after the already checked part of a batch, null for removed ones.
 */
type PendingReactions = Map<Ref<DocReaction>, DocReaction | null>

/**
 * Protects calculated ratings and keeps reactions unique per person.
 *
 * A person may have one reaction of each kind on a document, and one of each emoji. Only the
 * person who added a reaction may change or remove it. The system account is not restricted.
 */
export async function validateRatings (
  txes: Parameters<TxValidatorFunc>[0],
  control: TxValidatorControl
): Promise<void> {
  const pending: PendingReactions = new Map()
  for (const tx of txes) {
    if (tx.objectClass === rating.class.DocRating || tx.objectClass === rating.class.PersonRating) {
      reject('Direct modifications of ratings are not allowed.')
    }
    if (tx.objectClass !== rating.class.DocReaction) continue

    await validateReaction(tx as TxCUD<DocReaction>, control, pending)
  }
}

async function validateReaction (
  cud: TxCUD<DocReaction>,
  control: TxValidatorControl,
  pending: PendingReactions
): Promise<void> {
  if (cud._class === core.class.TxCreateDoc) {
    const reaction = TxProcessor.createDoc2Doc(cud as TxCreateDoc<DocReaction>)
    checkOwn(reaction, control)
    await checkUnique(reaction, control, pending)
    pending.set(reaction._id, reaction)
    return
  }

  const current = await findReaction(cud.objectId, control, pending)
  if (current !== undefined) {
    checkOwn(current, control)
  }
  if (cud._class === core.class.TxUpdateDoc) {
    const updated = validateReactionUpdate(cud as TxUpdateDoc<DocReaction>, current)
    checkOwn(updated, control)
    // Existing duplicates stay editable, only a change into a duplicate is rejected.
    if (current === undefined || !isSameReaction(current, updated)) {
      await checkUnique(updated, control, pending)
    }
    pending.set(updated._id, updated)
  } else if (cud._class === core.class.TxRemoveDoc) {
    // No error for a missing reaction, it is already removed.
    pending.set(cud.objectId, null)
  }
}

function validateReactionUpdate (update: TxUpdateDoc<DocReaction>, current: DocReaction | undefined): DocReaction {
  if (update.operations.reactionType !== undefined) {
    reject('Modifications of reaction type are not allowed.')
  }
  if (current === undefined) {
    reject('Reaction not found.')
  }
  if (update.operations.value === undefined || update.operations.value < 0 || update.operations.value > 10) {
    reject('Reaction value modification is required.')
  }
  return TxProcessor.updateDoc2Doc(clone(current), update)
}

/**
 * Uses only changes of reactions: other documents in the batch may have the same id in another domain.
 */
async function findReaction (
  _id: Ref<DocReaction>,
  control: TxValidatorControl,
  pending: PendingReactions
): Promise<DocReaction | undefined> {
  const changed = pending.get(_id)
  if (changed !== undefined) return changed ?? undefined
  return (await control.findAllUnfiltered(control.ctx, rating.class.DocReaction, { _id }, { limit: 1 })).shift()
}

async function checkUnique (
  reaction: DocReaction,
  control: TxValidatorControl,
  pending: PendingReactions
): Promise<void> {
  if (isSystem(control)) return
  const stored = await control.findAllUnfiltered(control.ctx, rating.class.DocReaction, {
    attachedTo: reaction.attachedTo,
    attachedToClass: reaction.attachedToClass,
    reactionType: reaction.reactionType,
    ...(reaction.reactionType === ReactionKind.Emoji ? { emoji: reaction.emoji } : {})
  })
  // The batch overrides the stored state, so a removed reaction can be added again.
  const others = [...stored.filter((it) => !pending.has(it._id)), ...pending.values()]
  if (
    others.some((it) => it !== null && it._id !== reaction._id && isSameReaction(it, reaction) && isOwn(it, control))
  ) {
    reject('Duplicate reaction is not allowed.')
  }
}

function checkOwn (reaction: DocReaction, control: TxValidatorControl): void {
  if (!isSystem(control) && !isOwn(reaction, control)) {
    throw new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))
  }
}

function isSystem (control: TxValidatorControl): boolean {
  return control.account.uuid === systemAccountUuid
}

/**
 * A person can act with any of their social ids. Older reactions may have no createdBy.
 */
function isOwn (reaction: DocReaction, control: TxValidatorControl): boolean {
  return control.account.socialIds.includes(reaction.createdBy ?? reaction.modifiedBy)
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
export default plugin(serverRatingId, {
  validator: {
    ValidateRatings: '' as Resource<TxValidatorFunc>
  }
})
