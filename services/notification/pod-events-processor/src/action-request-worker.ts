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
  const { client, accountClient } = await getClient(workspace)
  await deliverActionRequestReminder(
    {
      client,
      accountFor: async (identity) => await accountClient.findPersonBySocialId(identity, true),
      recipientFor: async (identity) => (await getClient(workspace, identity)).client
    },
    message,
    heartbeat
  )
}
