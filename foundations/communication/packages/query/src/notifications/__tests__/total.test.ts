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

test('unread totals include creates outside a partial window without adding display rows', async () => {
  const first = { ...NotificationProcessor.create(event('first')), created: new Date(1000) }
  const second: Notification = { ...first, id: 'second' as Notification['id'], created: new Date(2000) }
  const rows: WithTotal<Notification> = Object.assign([first, second], { total: 2 })
  const client = { findNotifications: jest.fn(async () => rows) } as unknown as FindClient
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

test('a strict unread window stays bounded across earlier, equal and later creation times', async () => {
  const rows: WithTotal<Notification> = Object.assign([], { total: 0 })
  const client = { findNotifications: jest.fn(async () => rows) } as unknown as FindClient
  const seen: Array<Window<Notification>> = []
  const query = new NotificationQuery(
    client,
    hulylake,
    1,
    { read: false, limit: 1, total: true, strict: true, order: SortingOrder.Descending },
    undefined,
    (window) => seen.push(window)
  )
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(seen.at(-1)?.getTotal()).toBe(0)

  await query.onEvent(event('first'))
  await query.onEvent({ ...event('older'), date: new Date(2000) })
  expect(seen.at(-1)?.getTotal()).toBe(2)
  expect(seen.at(-1)?.getResult().map(({ id }) => id)).toEqual(['first'])

  await query.onEvent(event('same-time'))
  expect(seen.at(-1)?.getTotal()).toBe(3)
  expect(seen.at(-1)?.getResult()).toHaveLength(1)

  await query.onEvent({ ...event('newest'), date: new Date(4000) })
  expect(seen.at(-1)?.getTotal()).toBe(4)
  expect(seen.at(-1)?.getResult().map(({ id }) => id)).toEqual(['newest'])
})

test('keeps the query total when a second subscriber starts with copied results', async () => {
  const first = NotificationProcessor.create(event('first'))
  const rows: WithTotal<Notification> = Object.assign([first], { total: 5 })
  const client = { findNotifications: jest.fn(async () => rows) } as unknown as FindClient
  const settings = { read: false, limit: 1, total: true, strict: true }
  const original = new NotificationQuery(client, hulylake, 1, settings, undefined, () => {})
  await new Promise((resolve) => setTimeout(resolve, 0))

  const copied = original.copyResult()
  if (copied === undefined) throw new Error('The active query was not loaded')
  const seen: Array<Window<Notification>> = []
  const subscriber = new NotificationQuery(client, hulylake, 2, settings, undefined, (window) => seen.push(window), copied)
  expect(subscriber.copyResult()?.getTotal()).toBe(5)
  expect(client.findNotifications).toHaveBeenCalledTimes(1)
  expect(seen.at(-1)?.getTotal()).toBe(5)
})

test('keeps the total within the caller date bounds after a matching event type arrives', async () => {
  const first = NotificationProcessor.create(event('first'))
  const rows: WithTotal<Notification> = Object.assign([first], { total: 1 })
  const client = { findNotifications: jest.fn(async () => rows) } as unknown as FindClient
  const seen: Array<Window<Notification>> = []
  const query = new NotificationQuery(
    client,
    hulylake,
    1,
    { created: { lessOrEqual: new Date(3500) }, limit: 1, strict: true, read: false, total: true },
    undefined,
    (window) => seen.push(window)
  )
  await new Promise((resolve) => setTimeout(resolve, 0))

  await query.onEvent({ ...event('outside-bound'), date: new Date(4000) })
  expect(seen.at(-1)?.getTotal()).toBe(1)
  expect(seen.at(-1)?.getResult().map(({ id }) => id)).toEqual(['first'])
})

test('uses the same default order for live events and the initial notification find', async () => {
  const first = NotificationProcessor.create(event('first'))
  const rows: WithTotal<Notification> = Object.assign([first], { total: 1 })
  const client = { findNotifications: jest.fn(async () => rows) } as unknown as FindClient
  const seen: Array<Window<Notification>> = []
  const query = new NotificationQuery(
    client,
    hulylake,
    1,
    { limit: 1, strict: true, read: false, total: true },
    undefined,
    (window) => seen.push(window)
  )
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(client.findNotifications).toHaveBeenCalledWith(expect.objectContaining({ order: SortingOrder.Ascending }), 1)

  await query.onEvent({ ...event('newer'), date: new Date(4000) })
  expect(seen.at(-1)?.getTotal()).toBe(2)
  expect(seen.at(-1)?.getResult().map(({ id }) => id)).toEqual(['first'])
})

test('publishes unread totals independently of rows outside a partial window', async () => {
  const first = NotificationProcessor.create({ ...event('first'), date: new Date(1000) })
  const second = NotificationProcessor.create({ ...event('second'), date: new Date(2000) })
  const third = NotificationProcessor.create(event('third'))
  const outside = { ...event('outside'), date: new Date(4000) }
  const inRange = { ...event('in-range'), date: new Date(1500) }
  const rows: WithTotal<Notification> = Object.assign([first, second, third], { total: 3 })
  const nextRows: WithTotal<Notification> = Object.assign([third, NotificationProcessor.create(outside)], { total: 2 })
  const client = {
    findNotifications: jest.fn().mockResolvedValueOnce(rows).mockResolvedValueOnce(nextRows)
  } as unknown as FindClient
  const seen: Array<Window<Notification>> = []
  const rowIds = (): Array<Notification['id']> | undefined => {
    const window = seen.at(-1)
    return window?.getResult().map(({ id }) => id)
  }
  const query = new NotificationQuery(
    client,
    hulylake,
    1,
    { read: false, limit: 2, total: true, order: SortingOrder.Ascending },
    undefined,
    (window) => seen.push(window)
  )
  await new Promise((resolve) => setTimeout(resolve, 0))

  expect(seen.at(-1)?.getTotal()).toBe(3)
  expect(rowIds()).toEqual(['first', 'second'])
  expect(seen.at(-1)?.hasNextPage()).toBe(true)

  await query.onEvent(outside)
  expect(seen.at(-1)?.getTotal()).toBe(4)
  expect(rowIds()).toEqual(['first', 'second'])

  await query.onEvent(inRange)
  expect(seen.at(-1)?.getTotal()).toBe(5)
  expect(rowIds()).toEqual(['first', 'in-range', 'second'])

  const publicationCount = seen.length
  await query.onEvent(inRange)
  await query.onEvent(event('read', true))
  expect(seen).toHaveLength(publicationCount)
  expect(seen.at(-1)?.getTotal()).toBe(5)
  expect(rowIds()).toEqual(['first', 'in-range', 'second'])

  expect(await query.requestLoadNextPage()).toEqual({ isDone: true })
  expect(seen.at(-1)?.hasNextPage()).toBe(false)
  expect(seen.at(-1)?.getTotal()).toBe(5)
  expect(rowIds()).toEqual(['first', 'in-range', 'second', 'third', 'outside'])

  await query.onEvent(outside)
  expect(seen.at(-1)?.getTotal()).toBe(5)
  expect(rowIds()).toEqual(['first', 'in-range', 'second', 'third', 'outside'])

  await query.onEvent({ ...event('after-tail'), date: new Date(5000) })
  expect(seen.at(-1)?.getTotal()).toBe(6)
  expect(rowIds()).toEqual(['first', 'in-range', 'second', 'third', 'outside', 'after-tail'])
})
