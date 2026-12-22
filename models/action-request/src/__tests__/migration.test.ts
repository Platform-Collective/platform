// SPDX-License-Identifier: EPL-2.0

import actionRequest, { ActionRequestStatus, actionRequestId } from '@hcengineering/action-request'
import type { MigrationClient } from '@hcengineering/model'
import { actionRequestOperation } from '../migration'

const day = 24 * 60 * 60 * 1000

describe('action request reminder migration', () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  it('publishes timers for open requests even when reminder settings were already migrated', async () => {
    jest.useFakeTimers().setSystemTime(10 * day)
    const open = {
      _id: 'open',
      _class: actionRequest.class.ActionRequest,
      status: ActionRequestStatus.Pending,
      reminderLimit: 2,
      remindersSent: 0,
      createdOn: day,
      nextReminderOn: 3 * day
    }
    const docs = [
      open,
      { ...open, _id: 'disabled', reminderEnabled: false },
      { ...open, _id: 'closed', status: ActionRequestStatus.Completed }
    ]
    const close = jest.fn()
    const sendQueueMessages = jest.fn()
    const client = {
      find: jest.fn().mockResolvedValue([]),
      traverse: jest.fn(async (_domain: unknown, query: { status?: ActionRequestStatus }) => ({
        next: jest
          .fn()
          .mockResolvedValueOnce(docs.filter(({ status }) => status === query.status))
          .mockResolvedValue(null),
        close
      })),
      update: jest.fn(),
      sendQueueMessages,
      create: jest.fn(),
      logger: { log: jest.fn(), error: jest.fn() },
      migrateState: new Map([[actionRequestId, new Set(['reminders-v1'])]])
    }

    await actionRequestOperation.migrate(client as unknown as MigrationClient, 'upgrade')

    expect(sendQueueMessages).toHaveBeenCalledTimes(1)
    expect(sendQueueMessages).toHaveBeenCalledWith(
      'timeMachine',
      [10 * day, 12 * day].map((targetDate, index) => {
        const sequence = index + 1
        const id = `actionRequestReminder:006f00700065006e:${sequence}:${targetDate}`
        return {
          type: 'schedule',
          id,
          targetDate,
          topic: 'scheduledNotification',
          data: { kind: 'actionRequestReminder', id, requestId: 'open', sequence, targetDate }
        }
      })
    )
    expect(close).toHaveBeenCalledTimes(1)
    expect(client.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ state: 'reminder-timers-v1' })
    )
  })
})
