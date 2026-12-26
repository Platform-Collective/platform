// SPDX-License-Identifier: EPL-2.0

import { createQuery, onClient, pluginConfigurationStore } from '@hcengineering/presentation'
import { get, type Writable } from 'svelte/store'
import { getCurrentPersonRef } from '../utils'
import { currentPersonRefStore, myOpenActionRequestsStore } from '../stores'

jest.mock('@hcengineering/action-request', () => ({
  __esModule: true,
  actionRequestId: 'action-request',
  ActionRequestStatus: { Pending: 'pending', Responded: 'responded' },
  default: { class: { ActionRequest: 'ActionRequest' }, string: { ActionRequest: 'Title', LoadFailed: 'LoadFailed' } }
}))
jest.mock('@hcengineering/core', () => ({ getCurrentAccount: jest.fn(() => ({ uuid: 'account-a' })) }))
jest.mock('@hcengineering/ui', () => {
  const { writable } = jest.requireActual('svelte/store')
  return { workspaceId: writable('workspace-a') }
})
jest.mock('@hcengineering/presentation', () => {
  const { writable } = jest.requireActual('svelte/store')
  return {
    createQuery: jest.fn(() => ({ query: jest.fn(), unsubscribe: jest.fn() })),
    onClient: jest.fn(),
    pluginConfigurationStore: writable({ has: jest.fn(() => false) })
  }
})
jest.mock('../utils', () => ({ getCurrentPersonRef: jest.fn(async () => 'person-a') }))
jest.mock('../errors', () => ({ showActionRequestError: jest.fn() }))

interface QueryMock {
  query: jest.Mock
  unsubscribe: jest.Mock
}

type RequestCallback = (rows: Array<{ _id: string }>) => void

async function settle (): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

test('disabled workspaces do not query action requests and enabling starts the subscriptions', async () => {
  const queries = (createQuery as jest.Mock).mock.results.map(({ value }) => value as QueryMock)
  const notifyClient = (onClient as jest.Mock).mock.calls[0][0] as (client: object, account: { uuid: string }) => void
  const configs = pluginConfigurationStore as unknown as Writable<{ has: jest.Mock }>

  notifyClient({}, { uuid: 'account-a' })
  await settle()

  expect(getCurrentPersonRef).not.toHaveBeenCalled()
  for (const query of queries) expect(query.query).not.toHaveBeenCalled()
  expect(get(currentPersonRefStore)).toBeUndefined()
  expect(get(myOpenActionRequestsStore)).toEqual([])

  configs.set({ has: jest.fn(() => true) })
  await settle()

  expect(getCurrentPersonRef).toHaveBeenCalledTimes(1)
  expect(queries[0].query).toHaveBeenCalledWith(
    'ActionRequest',
    { assignee: 'person-a', status: { $in: ['pending', 'responded'] } },
    expect.any(Function)
  )
  expect(queries[1].query).toHaveBeenCalledWith(
    'ActionRequest',
    { requester: 'person-a', status: { $in: ['pending', 'responded'] } },
    expect.any(Function)
  )
  expect(queries).toHaveLength(2)
  const callbacks = queries.map((query) => query.query.mock.calls[0][2] as RequestCallback)
  callbacks[0]([{ _id: 'incoming' }])
  callbacks[1]([{ _id: 'incoming' }, { _id: 'outgoing' }])
  expect(get(myOpenActionRequestsStore)).toEqual([{ _id: 'incoming' }, { _id: 'outgoing' }])
  for (const query of queries) {
    query.query.mockClear()
    query.unsubscribe.mockClear()
  }

  configs.set({ has: jest.fn(() => false) })

  expect(get(currentPersonRefStore)).toBeUndefined()
  expect(get(myOpenActionRequestsStore)).toEqual([])
  for (const query of queries) {
    expect(query.unsubscribe).toHaveBeenCalledTimes(1)
    expect(query.query).not.toHaveBeenCalled()
  }
  expect(getCurrentPersonRef).toHaveBeenCalledTimes(1)

  callbacks[0]([{ _id: 'late-incoming' }])
  callbacks[1]([{ _id: 'late-outgoing' }])
  await settle()
  expect(get(currentPersonRefStore)).toBeUndefined()
  expect(get(myOpenActionRequestsStore)).toEqual([])
})
