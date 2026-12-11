// SPDX-License-Identifier: EPL-2.0
import { get } from 'svelte/store'
import { AccountRole } from '@hcengineering/core'
import type { Account, AccountUuid, Client, PersonId } from '@hcengineering/core'
import { createQuery, onClient } from '@hcengineering/presentation'
import { InboxNotificationsClientImpl } from './inboxNotificationsClient'

jest.mock('./utils', () => ({ isActivityNotification: jest.fn() }))
jest.mock('@hcengineering/presentation', () => ({ createQuery: jest.fn(), getClient: jest.fn(), onClient: jest.fn() }))

test('legacy unread totals use the total of a bounded live query', async () => {
  const queries: Array<{ query: jest.Mock }> = []
  jest.mocked(createQuery).mockImplementation(() => {
    const query = { query: jest.fn() }
    queries.push(query)
    return query as unknown as ReturnType<typeof createQuery>
  })
  const client = InboxNotificationsClientImpl.createClient()
  const init = jest.mocked(onClient).mock.calls.at(-1)?.[0]
  const initClient: Client = {
    findAll: jest.fn(),
    tx: jest.fn(),
    searchFulltext: jest.fn(),
    getHierarchy: jest.fn(),
    getModel: jest.fn(),
    findOne: jest.fn(),
    findAllPage: jest.fn(),
    iterateAll: jest.fn(),
    close: jest.fn(),
    domainRequest: jest.fn()
  }
  const account: Account = {
    uuid: 'account' as AccountUuid,
    role: AccountRole.User,
    primarySocialId: 'account' as PersonId,
    socialIds: [],
    fullSocialIds: []
  }
  await init?.(initClient, account)
  const countQuery = queries.flatMap((query) => query.query.mock.calls).find((call) => call[1].isViewed === false)
  expect(countQuery).toBeDefined()
  expect(countQuery?.[1]).toEqual({ user: 'account', archived: false, isViewed: false })
  expect(countQuery?.[3]).toEqual({ limit: 1, total: true, projection: { _id: 1 } })
  countQuery?.[2](Object.assign([{ _id: 'notification' }], { total: 1001 }))
  const unread = client.unreadCount
  expect(get(unread)).toBe(1001)
  client.activityInboxNotifications.set([])
  expect(get(unread)).toBe(1001)
  countQuery?.[2](Object.assign([], { total: 0 }))
  expect(get(unread)).toBe(0)
})
