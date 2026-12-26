// SPDX-License-Identifier: EPL-2.0

import type { ActionRequestReminderMessage } from '@hcengineering/action-request'
import type { WorkspaceUuid } from '@hcengineering/core'
import { deliverActionRequestReminder } from '@hcengineering/server-action-request-resources'
import { getClient } from './client'

export async function handleActionRequestReminder (
  workspace: WorkspaceUuid,
  message: ActionRequestReminderMessage,
  heartbeat: () => Promise<void>
): Promise<void> {
  const { client } = await getClient(workspace)
  await deliverActionRequestReminder(client, message, heartbeat)
}
