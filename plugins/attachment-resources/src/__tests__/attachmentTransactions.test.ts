// SPDX-License-Identifier: EPL-2.0
import type { Attachment } from '@hcengineering/attachment'
import type { Class, Doc, Ref, Space, TxOperations } from '@hcengineering/core'
import {
  prepareAttachmentTransaction,
  type AttachmentTransactionCallbacks,
  type AttachmentTransactionState
} from '../attachmentTransactions'

const attachmentClass = 'Attachment' as Ref<Class<Attachment>>
const parentId = 'parent' as Ref<Doc>
const parentClass = 'Parent' as Ref<Class<Doc>>
const space = 'space' as Ref<Space>

function harness (): {
  state: AttachmentTransactionState
  callbacks: AttachmentTransactionCallbacks
  op: TxOperations
  addCollection: jest.Mock
  prepare: () => ReturnType<typeof prepareAttachmentTransaction>
} {
  const current = { _id: 'a', file: 'blob-a' } as unknown as Attachment
  const state: AttachmentTransactionState = {
    attachments: new Map([[current._id, current]]),
    newAttachments: new Set([current._id]),
    removedAttachments: new Set(),
    originalAttachments: new Set()
  }
  const callbacks: AttachmentTransactionCallbacks = {
    removeDraft: jest.fn(),
    saveDraft: jest.fn().mockResolvedValue(undefined),
    setSaved: jest.fn(),
    reportError: jest.fn()
  }
  const addCollection = jest.fn().mockResolvedValue(undefined)
  const op = {
    addCollection,
    removeCollection: jest.fn().mockResolvedValue(undefined)
  } as unknown as TxOperations
  return {
    state,
    callbacks,
    op,
    addCollection,
    prepare: async () =>
      await prepareAttachmentTransaction(op, attachmentClass, parentId, parentClass, space, state, callbacks)
  }
}

describe('deferred attachment transactions', () => {
  it('retains uploaded refs through a failed commit and reuses their IDs', async () => {
    const { state, callbacks, addCollection, prepare } = harness()
    await prepare()
    expect(state.newAttachments.has('a' as Ref<Attachment>)).toBe(true)
    expect(callbacks.removeDraft).not.toHaveBeenCalled()
    const complete = await prepare()
    expect(addCollection.mock.calls.map((call) => call[6])).toEqual(['a', 'a'])
    complete()
    complete()
    expect(state.newAttachments.size).toBe(0)
    expect(callbacks.removeDraft).toHaveBeenCalledWith(false)
  })

  it('does not consume refs when preparation partially fails', async () => {
    const { state, addCollection, prepare } = harness()
    const other = { _id: 'b', file: 'blob-b' } as unknown as Attachment
    state.attachments.set(other._id, other)
    state.newAttachments.add(other._id)
    addCollection.mockResolvedValueOnce('a').mockRejectedValueOnce(new Error('queue'))
    await expect(prepare()).rejects.toThrow('queue')
    expect(Array.from(state.newAttachments)).toEqual(['a', 'b'])
  })

  it('keeps staged refs after an ambiguous commit and a canceled retry', async () => {
    const { state, callbacks, prepare } = harness()
    const first = await prepare()
    first.markCommitUncertain()
    first()
    const retry = await prepare()
    retry.cancelBeforeCommit()
    retry()
    expect(Array.from(state.newAttachments)).toEqual(['a'])
    expect(callbacks.removeDraft).not.toHaveBeenCalled()
  })

  it('does not finalize attachments added after preparation', async () => {
    const { state, callbacks, prepare } = harness()
    const complete = await prepare()
    state.newAttachments.add('later' as Ref<Attachment>)
    complete()
    expect(Array.from(state.newAttachments)).toEqual(['later'])
    expect(callbacks.removeDraft).not.toHaveBeenCalled()
    expect(callbacks.saveDraft).toHaveBeenCalled()
  })
})
