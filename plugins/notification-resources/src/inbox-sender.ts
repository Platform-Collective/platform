// SPDX-License-Identifier: EPL-2.0

import type { ActivityMessage } from '@hcengineering/activity'
import core from '@hcengineering/core'
import notification, { type ActivityInboxNotification } from '@hcengineering/notification'
import { getEmbeddedLabel, type IntlString } from '@hcengineering/platform'

/** Gets the fallback label for the activity shown in an Inbox preview. */
export function inboxSenderFallback (notificationRow: ActivityInboxNotification, message: ActivityMessage): IntlString {
  if ((message.createdBy ?? message.modifiedBy) === core.account.System) return core.string.System

  const stored = notificationRow.intlParams?.senderName
  return notificationRow.attachedTo === message._id && typeof stored === 'string' && stored.trim() !== ''
    ? getEmbeddedLabel(stored)
    : notification.string.UnknownSender
}
