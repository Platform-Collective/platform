// SPDX-License-Identifier: EPL-2.0

import { getCurrentAccount } from '@hcengineering/core'
import { translate } from '@hcengineering/platform'
import { createQuery, onClient } from '@hcengineering/presentation'
import { addNotification, rootBarIdentity, workspaceId } from '@hcengineering/ui'
import { get, type Writable } from 'svelte/store'
import type * as svelteStore from 'svelte/store'
import type * as errorsModule from '../errors'
import { showActionRequestError } from '../errors'
import type * as storesModule from '../stores'

jest.mock('@hcengineering/action-request', () => ({
  __esModule: true,
  ActionRequestStatus: { Pending: 'pending', Responded: 'responded' },
  default: { class: { ActionRequest: 'ActionRequest' }, string: { ActionRequest: 'Title', LoadFailed: 'LoadFailed' } }
}))
jest.mock('@hcengineering/core', () => ({ getCurrentAccount: jest.fn() }))
jest.mock('@hcengineering/ui', () => {
  const { writable } = jest.requireActual<typeof svelteStore>('svelte/store')
  return {
    rootBarIdentity: writable(undefined),
    workspaceId: writable('workspace-a'),
    addNotification: jest.fn(),
    NotificationSeverity: { Error: 'error' }
  }
})
jest.mock('@hcengineering/presentation', () => ({
  createQuery: jest.fn(() => ({ query: jest.fn(), unsubscribe: jest.fn() })),
  onClient: jest.fn()
}))
jest.mock('../utils', () => ({ getCurrentPersonRef: jest.fn((client: { lookup: unknown }) => client.lookup) }))
jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: jest.fn() } }))
jest.mock('@hcengineering/platform', () => ({ translate: jest.fn(async (label: string) => label) }))
jest.mock('@hcengineering/view-resources', () => ({ SimpleNotification: {} }))
jest.mock('../errors', () => ({
  showActionRequestError: jest.fn(jest.requireActual<typeof errorsModule>('../errors').showActionRequestError)
}))

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
}

interface QueryMock {
  query: jest.Mock
  unsubscribe: jest.Mock
}

interface TestIdentity {
  client: object
  workspace: string
  account: string
}

type RequestCallback = (rows: Array<{ _id: string }>) => void

const getCurrentAccountMock = getCurrentAccount as jest.Mock
const createQueryMock = createQuery as jest.Mock
const onClientMock = onClient as jest.Mock
const showActionRequestErrorMock = showActionRequestError as jest.Mock
const addNotificationMock = addNotification as jest.Mock
const translateMock = translate as jest.Mock
const identityStore = rootBarIdentity as unknown as Writable<TestIdentity | undefined>
const workspaceStore = workspaceId as Writable<string>

function deferred<T> (): Deferred<T> {
  let resolve!: Deferred<T>['resolve']
  let reject!: Deferred<T>['reject']
  const promise = new Promise<T>((_resolve, _reject) => {
    resolve = _resolve
    reject = _reject
  })
  return { promise, resolve, reject }
}

async function settle (): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

test('only the confirmed current installation can publish action-request state', async () => {
  const accountA = { uuid: 'account-a' }
  const accountB = { uuid: 'account-b' }
  let account = accountA
  getCurrentAccountMock.mockImplementation(() => account)
  const stores = jest.requireActual<typeof storesModule>('../stores')
  const subscriptions = createQueryMock.mock.results.map(({ value }) => value as QueryMock)
  expect(subscriptions).toHaveLength(2)
  const callbacks = subscriptions.map((query) => {
    let activeCallback: RequestCallback | undefined
    query.unsubscribe.mockImplementation(() => {
      activeCallback = undefined
    })
    query.query.mockImplementation((_class: string, _query: unknown, callback: RequestCallback) => {
      if (activeCallback?.toString() !== callback.toString()) activeCallback = callback
    })
    return () => activeCallback
  })
  const notifyClient = onClientMock.mock.calls[0][0] as (
    client: { lookup: Promise<string | undefined> },
    account: { uuid: string }
  ) => void
  const identityA = { client: {}, workspace: 'workspace-a', account: accountA.uuid }
  identityStore.set(identityA)
  notifyClient({ lookup: Promise.resolve('person-a') }, accountA)
  await settle()
  expect(get(stores.currentPersonRefStore)).toBe('person-a')
  const status = { $in: ['pending', 'responded'] }
  expect(subscriptions[0].query).toHaveBeenCalledWith(
    'ActionRequest',
    { assignee: 'person-a', status },
    expect.any(Function)
  )
  expect(subscriptions[1].query).toHaveBeenCalledWith(
    'ActionRequest',
    { requester: 'person-a', status },
    expect.any(Function)
  )
  const [assigneeA, requesterA] = callbacks.map((current) => current())
  assigneeA!([{ _id: 'request-a' }])
  requesterA!([{ _id: 'request-a' }, { _id: 'outgoing-a' }])
  expect(get(stores.myOpenActionRequestsStore)).toEqual([{ _id: 'request-a' }, { _id: 'outgoing-a' }])

  notifyClient({ lookup: Promise.resolve('person-a') }, accountA)
  await settle()
  const [updatedAssignee, updatedRequester] = callbacks.map((current) => current())
  updatedAssignee!([{ _id: 'updated-a' }])
  updatedRequester!([{ _id: 'updated-a' }])
  assigneeA!([{ _id: 'superseded-assignee' }])
  requesterA!([{ _id: 'superseded-requester' }])
  expect(get(stores.myOpenActionRequestsStore)).toEqual([{ _id: 'updated-a' }])

  const oldSuccess = deferred<string>()
  const oldFailure = deferred<string>()
  notifyClient({ lookup: oldSuccess.promise }, accountA)
  notifyClient({ lookup: oldFailure.promise }, accountA)
  identityStore.set(undefined)
  expect(get(stores.currentPersonRefStore)).toBeUndefined()
  expect(get(stores.myOpenActionRequestsStore)).toEqual([])
  account = accountB
  workspaceStore.set('workspace-b')
  const identityB = { client: {}, workspace: 'workspace-b', account: accountB.uuid }
  identityStore.set(identityB)
  notifyClient({ lookup: Promise.resolve('person-b') }, accountB)
  await settle()
  const [assigneeB, requesterB] = callbacks.map((current) => current())
  assigneeB!([{ _id: 'request-b' }])
  requesterB!([{ _id: 'outgoing-b' }])
  assigneeA!([{ _id: 'late-a' }])
  requesterA!([{ _id: 'late-outgoing-a' }])
  oldSuccess.resolve('late-person-a')
  oldFailure.reject(new Error('late failure'))
  await settle()
  expect(get(stores.currentPersonRefStore)).toBe('person-b')
  expect(get(stores.myOpenActionRequestsStore)).toEqual([{ _id: 'request-b' }, { _id: 'outgoing-b' }])
  expect(showActionRequestErrorMock).not.toHaveBeenCalled()

  notifyClient({ lookup: Promise.resolve(undefined) }, accountB)
  await settle()
  expect(get(stores.currentPersonRefStore)).toBeUndefined()
  expect(get(stores.myOpenActionRequestsStore)).toEqual([])
  const error = new Error('current failure')
  notifyClient({ lookup: Promise.reject(error) }, accountB)
  await settle()
  expect(get(stores.currentPersonRefStore)).toBeNull()
  expect(showActionRequestErrorMock).toHaveBeenCalledWith('LoadFailed', error, expect.any(Function))
  await showActionRequestErrorMock.mock.results.at(-1)?.value
  expect(addNotificationMock).toHaveBeenCalledTimes(1)
  const translation = deferred<string>()
  translateMock.mockImplementationOnce(async () => await translation.promise)
  notifyClient({ lookup: Promise.reject(new Error('retired during translation')) }, accountB)
  await settle()
  expect(translateMock).toHaveBeenLastCalledWith('Title', {})
  identityStore.set(undefined)
  translation.resolve('title')
  await showActionRequestErrorMock.mock.results.at(-1)?.value
  expect(addNotificationMock).toHaveBeenCalledTimes(1)
  for (const query of subscriptions) expect(query.unsubscribe).toHaveBeenCalled()
})
