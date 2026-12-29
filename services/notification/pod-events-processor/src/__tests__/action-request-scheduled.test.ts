// SPDX-License-Identifier: EPL-2.0

import contact from '@hcengineering/contact'
import core, { MeasureMetricsContext, type WorkspaceUuid } from '@hcengineering/core'
import notification from '@hcengineering/notification'
import type { ConsumerControl } from '@hcengineering/server-core'
import { getClient } from '../client'
import type { ScheduledNotificationMessage } from '../types'
import { handleScheduledNotification } from '../worker'

jest.mock('../client', () => ({ getClient: jest.fn() }))

it('commits one in-app event for the same action request slot across redelivery', async () => {
  const requestClass = 'action-request:class:ActionRequest'
  const targetDate = Date.now() - 1
  const request = {
    _id: 'request',
    _class: requestClass,
    attachedTo: 'issue',
    assignee: 'employee',
    requester: 'requester',
    status: 'pending',
    space: 'project',
    createdOn: 0,
    modifiedOn: 0,
    reminderScheduleId: 'schedule',
    reminderModuleModifiedOn: 123,
    reminderEnabled: true,
    nextReminderOn: targetDate,
    reminderLimit: 2,
    reminderInterval: 1,
    reminderIntervalUnit: 'hours',
    remindersSent: 0
  }
  const visibleEvents: string[] = []
  const pendingEvents: string[] = []
  let pendingUpdate: Partial<typeof request>
  const claim = {
    match: jest.fn(),
    notMatch: jest.fn(),
    createDoc: jest.fn(async (klass: string, space: string, data: unknown, id?: string) => {
      if (klass === notification.class.CommonInboxNotification && id !== undefined) pendingEvents.push(id)
      return 'inbox-context'
    }),
    update: jest.fn(async (doc: unknown, changes: Partial<typeof request>) => {
      pendingUpdate = changes
    }),
    commit: jest.fn(async () => {
      visibleEvents.push(...pendingEvents)
      pendingEvents.length = 0
      Object.assign(request, pendingUpdate)
      return { result: true }
    })
  }
  const client = {
    apply: jest.fn(() => claim),
    findOne: jest.fn(async (klass: string) => {
      switch (klass) {
        case core.class.PluginConfiguration:
          return { _id: 'configuration', enabled: true, modifiedOn: 123 }
        case 'tracker:class:Project':
          return { _id: 'project', members: ['receiver'] }
        case requestClass:
          return { ...request }
        case contact.mixin.Employee:
          return { personUuid: 'receiver' }
        case contact.class.PersonSpace:
          return { _id: 'receiver-space' }
        case 'tracker:class:Issue':
          return { _id: 'issue', _class: klass, space: 'project', title: 'Synthetic issue' }
        default:
          return undefined
      }
    })
  }
  jest.mocked(getClient).mockResolvedValue({
    client
  } as unknown as Awaited<ReturnType<typeof getClient>>)

  const ctx = new MeasureMetricsContext('action-request-reminder', {})
  const control = { heartbeat: jest.fn(async () => {}) } as unknown as ConsumerControl
  const message = {
    kind: 'actionRequestReminder',
    id: 'timer',
    requestId: 'request',
    scheduleId: 'schedule',
    sequence: 1,
    targetDate
  } as unknown as ScheduledNotificationMessage
  await handleScheduledNotification(ctx, 'workspace' as WorkspaceUuid, message, control)
  await handleScheduledNotification(ctx, 'workspace' as WorkspaceUuid, message, control)

  expect(visibleEvents).toEqual(['actionRequestReminderInbox:timer'])
  expect(request.remindersSent).toBe(1)
})
