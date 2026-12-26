// SPDX-License-Identifier: EPL-2.0
import type { Attachment } from '@hcengineering/attachment'
import type { Class, Doc, Ref, Space, TxOperations } from '@hcengineering/core'
import type { CreateFinalizer } from '@hcengineering/presentation'

export interface AttachmentTransactionState {
  attachments: Map<Ref<Attachment>, Attachment>
  newAttachments: Set<Ref<Attachment>>
  removedAttachments: Set<Attachment>
  originalAttachments: Set<Ref<Attachment>>
}

export interface AttachmentTransactionCallbacks {
  removeDraft: (removeFiles: boolean) => void
  saveDraft: () => Promise<void>
  setSaved: (saved: boolean) => void
  reportError: (error: unknown) => void
}

export async function prepareAttachmentTransaction (
  op: TxOperations,
  attachmentClass: Ref<Class<Attachment>>,
  id: Ref<Doc>,
  attachedToClass: Ref<Class<Doc>>,
  space: Ref<Space>,
  state: AttachmentTransactionState,
  callbacks: AttachmentTransactionCallbacks
): Promise<CreateFinalizer> {
  const added = Array.from(state.newAttachments)
    .map((id) => state.attachments.get(id))
    .filter((doc): doc is Attachment => doc !== undefined)
  const removed = Array.from(state.removedAttachments)
  for (const doc of added) {
    await op.addCollection(attachmentClass, space, id, attachedToClass, 'attachments', doc, doc._id)
  }
  for (const doc of removed) {
    if (state.originalAttachments.has(doc._id)) {
      await op.removeCollection(doc._class, doc.space, doc._id, doc.attachedTo, doc.attachedToClass, 'attachments')
    }
  }

  let completed = false
  const stop = (): void => {
    completed = true
  }
  const finalize = (() => {
    if (completed) return
    stop()
    for (const doc of added) {
      state.newAttachments.delete(doc._id)
      state.originalAttachments.add(doc._id)
    }
    for (const doc of removed) {
      state.removedAttachments.delete(doc)
      state.newAttachments.delete(doc._id)
      state.originalAttachments.delete(doc._id)
    }
    const saved = state.newAttachments.size === 0 && state.removedAttachments.size === 0
    callbacks.setSaved(saved)
    if (saved) callbacks.removeDraft(false)
    else void callbacks.saveDraft().catch(callbacks.reportError)
  }) as CreateFinalizer
  finalize.cancelBeforeCommit = stop
  finalize.markCommitUncertain = stop
  return finalize
}
