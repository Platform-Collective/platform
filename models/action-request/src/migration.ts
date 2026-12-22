// SPDX-License-Identifier: EPL-2.0

import actionRequest, {
  ActionRequestStatus,
  actionRequestId,
  actionRequestReminderTimers,
  resolveActionRequestReminderSettings,
  getActionRequestReminderSchedule,
  type ActionRequest,
  type WorkspaceActionRequestSettings
} from '@hcengineering/action-request'
import {
  tryMigrate,
  type MigrateOperation,
  type MigrationClient,
  type MigrationUpgradeClient
} from '@hcengineering/model'
import { DOMAIN_SETTING } from '@hcengineering/setting'
import { DOMAIN_ACTION_REQUEST } from './index'

async function migrateReminderSettings (client: MigrationClient): Promise<void> {
  const workspace = await findWorkspaceSettings(client)
  const now = Date.now()
  const iterator = await client.traverse<ActionRequest>(DOMAIN_ACTION_REQUEST, {
    _class: actionRequest.class.ActionRequest
  })
  try {
    while (true) {
      const docs = await iterator.next(50)
      if (docs === null || docs.length === 0) break
      for (const request of docs) {
        const settings = resolveActionRequestReminderSettings(request, workspace)
        await client.update(
          DOMAIN_ACTION_REQUEST,
          { _id: request._id },
          {
            ...settings,
            remindersSent: request.remindersSent ?? 0,
            nextReminderOn: getActionRequestReminderSchedule(request, settings, now)[0]?.targetDate ?? null
          }
        )
      }
    }
  } finally {
    await iterator.close()
  }
}

async function findWorkspaceSettings (client: MigrationClient): Promise<WorkspaceActionRequestSettings | undefined> {
  return (
    await client.find<WorkspaceActionRequestSettings>(
      DOMAIN_SETTING,
      { _id: actionRequest.ids.WorkspaceActionRequestSettings },
      { limit: 1 }
    )
  )[0]
}

async function migrateReminderTimers (client: MigrationClient): Promise<void> {
  const settings = await findWorkspaceSettings(client)
  const now = Date.now()
  const iterator = await client.traverse<ActionRequest>(DOMAIN_ACTION_REQUEST, {
    _class: actionRequest.class.ActionRequest,
    status: ActionRequestStatus.Pending
  })
  try {
    while (true) {
      const requests = await iterator.next(50)
      if (requests === null || requests.length === 0) break
      for (const request of requests) {
        const timers = actionRequestReminderTimers(request, settings, now)
        if (timers.length > 0) {
          await client.update(DOMAIN_ACTION_REQUEST, { _id: request._id }, { nextReminderOn: timers[0].targetDate })
          await client.sendQueueMessages('timeMachine', timers)
        }
      }
    }
  } finally {
    await iterator.close()
  }
}

export const actionRequestOperation: MigrateOperation = {
  async migrate (client: MigrationClient, mode): Promise<void> {
    await tryMigrate(mode, client, actionRequestId, [
      {
        state: 'reminders-v1',
        func: migrateReminderSettings
      },
      {
        state: 'reminder-timers-v1',
        mode: 'upgrade',
        func: migrateReminderTimers
      }
    ])
  },
  async upgrade (state: Map<string, Set<string>>, client: () => Promise<MigrationUpgradeClient>): Promise<void> {}
}
