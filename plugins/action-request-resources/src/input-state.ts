// SPDX-License-Identifier: EPL-2.0

import type { ActivityMessage } from '@hcengineering/activity'
import chunter, { type ChatMessageCreatedEvent } from '@hcengineering/chunter'
import type { Doc, Markup, Ref, Timestamp } from '@hcengineering/core'
import type { Issue } from '@hcengineering/tracker'

export interface ResponseRequestDraft {
  required: boolean
  dueDate: Timestamp | null
}

export function retryResponseRequest (consumed: ConsumedResponseRequest): ResponseRequestDraft {
  return { required: true, dueDate: consumed.dueDate }
}

export interface ConsumedResponseRequest {
  issue: Issue
  messageId: Ref<ActivityMessage>
  message: Markup
  dueDate: Timestamp | null
}

export function consumeResponseRequest (
  draft: ResponseRequestDraft,
  event: ChatMessageCreatedEvent,
  objectId: Ref<Doc>
): ConsumedResponseRequest | undefined {
  if (!draft.required || event._class !== chunter.class.ChatMessage || event.object._id !== objectId) return undefined
  draft.required = false
  const dueDate = draft.dueDate
  draft.dueDate = null
  return { issue: event.object as Issue, messageId: event._id, message: event.message, dueDate }
}
