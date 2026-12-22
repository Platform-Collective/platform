// SPDX-License-Identifier: EPL-2.0

import chunter, { type ChatMessageCreatedEvent } from '@hcengineering/chunter'
import type { Doc, Ref } from '@hcengineering/core'
import { consumeResponseRequest, retryResponseRequest, type ResponseRequestDraft } from '../input-state'

function createdEvent (): ChatMessageCreatedEvent {
  return {
    _id: 'message',
    _class: chunter.class.ChatMessage,
    space: 'project',
    object: { _id: 'issue' },
    message: 'markup',
    attachments: 0
  } as unknown as ChatMessageCreatedEvent
}

describe('consumeResponseRequest', () => {
  it('consumes the switch only on the first matching message creation', () => {
    const draft: ResponseRequestDraft = { required: true, dueDate: 1234 }
    const event = createdEvent()

    expect(consumeResponseRequest(draft, event, 'issue' as Ref<Doc>)).toMatchObject({
      messageId: 'message',
      dueDate: 1234
    })
    expect(draft).toEqual({ required: false, dueDate: null })
    expect(consumeResponseRequest(draft, event, 'issue' as Ref<Doc>)).toBeUndefined()
  })

  it('does not consume a disabled switch or another object message', () => {
    const disabled: ResponseRequestDraft = { required: false, dueDate: null }
    expect(consumeResponseRequest(disabled, createdEvent(), 'issue' as Ref<Doc>)).toBeUndefined()

    const otherObject: ResponseRequestDraft = { required: true, dueDate: 1234 }
    expect(consumeResponseRequest(otherObject, createdEvent(), 'other' as Ref<Doc>)).toBeUndefined()
    expect(otherObject).toEqual({ required: true, dueDate: 1234 })
  })

  it('ignores thread replies', () => {
    const draft: ResponseRequestDraft = { required: true, dueDate: null }
    const event = { ...createdEvent(), _class: chunter.class.ThreadMessage }
    expect(consumeResponseRequest(draft, event, 'issue' as Ref<Doc>)).toBeUndefined()
    expect(draft.required).toBe(true)
  })

  it('restores the switch and due date for a retry after creation fails', () => {
    const draft: ResponseRequestDraft = { required: true, dueDate: 1234 }
    const consumed = consumeResponseRequest(draft, createdEvent(), 'issue' as Ref<Doc>)
    expect(consumed).toBeDefined()
    if (consumed !== undefined) expect(retryResponseRequest(consumed)).toEqual({ required: true, dueDate: 1234 })
  })
})
