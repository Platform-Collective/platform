// SPDX-License-Identifier: EPL-2.0
import {
  NotificationEventType,
  type CreateNotificationEvent,
  type FindClient
} from '@hcengineering/communication-sdk-types'
import {
  type Notification,
  type Window,
  type WithTotal,
  NotificationType,
  SortingOrder
} from '@hcengineering/communication-types'
import type { HulylakeWorkspaceClient } from '@hcengineering/hulylake-client'
import { NotificationProcessor } from '@hcengineering/communication-shared'
import { NotificationQuery } from '../query'

function event (id: string, read = false): CreateNotificationEvent {
  return {
    type: NotificationEventType.CreateNotification,
    notificationId: id as Notification['id'],
    contextId: 'context' as Notification['contextId'],
    cardId: 'card' as Notification['cardId'],
    messageId: 'message' as Notification['messageId'],
    creator: 'creator' as Notification['creator'],
    blobId: 'blob' as Notification['blobId'],
    account: 'account' as Notification['account'],
    notificationType: NotificationType.Message,
    content: { title: 'Message', shortText: 'New message', senderName: 'Sender' },
    read,
    date: new Date(3000)
  }
}

test('unread totals include creates outside a partial window without adding display rows', async () => {
  const first = { ...NotificationProcessor.create(event('first')), created: new Date(1000) }
  const second: Notification = { ...first, id: 'second' as Notification['id'], created: new Date(2000) }
  const rows: WithTotal<Notification> = Object.assign([first, second], { total: 2 })
  const client = { findNotifications: jest.fn(async () => rows) } as unknown as FindClient
  const hulylake: HulylakeWorkspaceClient = {
    head: jest.fn(),
    get: jest.fn(),
    put: jest.fn(),
    patch: jest.fn(),
    delete: jest.fn(),
    getJson: jest.fn(),
    putJson: jest.fn(),
    patchJson: jest.fn()
  }
  const seen: Array<Window<Notification>> = []
  const query = new NotificationQuery(
    client,
    hulylake,
    1,
    { read: false, limit: 1, total: true, order: SortingOrder.Ascending },
    undefined,
    (window) => seen.push(window)
  )
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(seen.at(-1)?.getTotal()).toBe(2)
  await query.onEvent(event('third'))
  expect(seen.at(-1)?.getTotal()).toBe(3)
  expect(seen.at(-1)?.getResult()).toHaveLength(1)
  await query.onEvent(event('read', true))
  expect(seen.at(-1)?.getTotal()).toBe(3)
})
