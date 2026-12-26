// SPDX-License-Identifier: EPL-2.0

import chunter, { type ChatMessage } from '@hcengineering/chunter'
import type { Doc } from '@hcengineering/core'
import { getClient } from '@hcengineering/presentation'
import tracker from '@hcengineering/tracker'
import { showPopup } from '@hcengineering/ui'
import CreateActionRequestPopup from './components/CreateActionRequestPopup.svelte'

export async function requestResponse (doc: Doc | Doc[] | undefined): Promise<void> {
  if (doc === undefined || Array.isArray(doc)) return
  showPopup(CreateActionRequestPopup, { message: doc as ChatMessage }, 'center')
}

export async function canRequestResponse (doc?: Doc | Doc[]): Promise<boolean> {
  if (doc === undefined || Array.isArray(doc)) return false
  const hierarchy = getClient().getHierarchy()
  const message = doc as ChatMessage
  return (
    hierarchy.isDerived(message._class, chunter.class.ChatMessage) &&
    hierarchy.isDerived(message.attachedToClass, tracker.class.Issue)
  )
}
