// SPDX-License-Identifier: EPL-2.0
import { subscribePush } from './utils'

jest.mock('@hcengineering/activity', () => ({}))
jest.mock('@hcengineering/activity-resources', () => ({}))
jest.mock('@hcengineering/analytics', () => ({}))
jest.mock('@hcengineering/chunter', () => ({}))
jest.mock('@hcengineering/view', () => ({}))
jest.mock('@hcengineering/view-resources', () => ({}))
jest.mock('./inboxNotificationsClient', () => ({}))
jest.mock('svelte/store', () => ({ writable: () => ({ set: jest.fn() }) }))

jest.mock('@hcengineering/core', () => ({
  space: { Workspace: 'workspace' },
  getCurrentAccount: () => ({ uuid: 'test-account' })
}))
jest.mock('@hcengineering/notification', () => ({
  class: { PushSubscription: 'subscription' },
  metadata: { PushPublicKey: 'push-public-key' }
}))
jest.mock('@hcengineering/platform', () => ({
  getMetadata: () => btoa(String.fromCharCode(4, ...new Uint8Array(64)))
}))
jest.mock('@hcengineering/presentation', () => ({
  createQuery: () => ({ query: jest.fn() }),
  onClient: jest.fn(),
  getClient: () => ({ createDoc })
}))
jest.mock('@hcengineering/ui', () => ({
  getCurrentLocation: () => ({ path: ['workbench', 'test-workspace'] })
}))

const createDoc = jest.fn()
const importKey = jest.fn().mockResolvedValue(undefined)
const subscribe = jest.fn()
const isBrave = jest.fn()
const requestPermission = jest.fn()

const browserGlobals = {
  window: { PushManager: {} },
  navigator: {
    brave: { isBrave },
    serviceWorker: {
      getRegistration: async () => ({
        update: jest.fn().mockResolvedValue(undefined),
        pushManager: {
          getSubscription: jest.fn().mockResolvedValue(null),
          subscribe
        }
      })
    }
  },
  Notification: { requestPermission },
  crypto: { subtle: { importKey } }
}

const globalKeys = Object.keys(browserGlobals) as Array<keyof typeof browserGlobals>
const originalDescriptors = Object.getOwnPropertyDescriptors(globalThis)

beforeAll(() => {
  for (const key of globalKeys) {
    Object.defineProperty(globalThis, key, { configurable: true, value: browserGlobals[key] })
  }
})

afterAll(() => {
  for (const key of globalKeys) {
    const descriptor = originalDescriptors[key]
    if (descriptor === undefined) Reflect.deleteProperty(globalThis, key)
    else Object.defineProperty(globalThis, key, descriptor)
  }
})

beforeEach(() => {
  createDoc.mockReset()
  subscribe.mockReset()
  isBrave.mockReset().mockResolvedValue(true)
  requestPermission.mockResolvedValue('granted')
  jest.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  jest.restoreAllMocks()
})

it('reports a Brave registration failure when the push manager rejects', async () => {
  subscribe.mockRejectedValue(new DOMException('Registration failed', 'AbortError'))

  await expect(subscribePush()).resolves.toBe('brave_registration_error')
  expect(createDoc).not.toHaveBeenCalled()
})

it('logs the original Brave push registration error exactly once', async () => {
  const error = new DOMException('Registration failed', 'AbortError')
  subscribe.mockRejectedValue(error)

  await expect(subscribePush()).resolves.toBe('brave_registration_error')
  expect(console.error).toHaveBeenCalledTimes(1)
  expect(console.error).toHaveBeenCalledWith('Service Worker registration failed:', error)
})

it('reports a network error when the service worker is inactive in Brave', async () => {
  const error = new DOMException('No active service worker', 'InvalidStateError')
  subscribe.mockRejectedValue(error)

  await expect(subscribePush()).resolves.toBe('network_error')
  expect(isBrave).not.toHaveBeenCalled()
  expect(createDoc).not.toHaveBeenCalled()
  expect(console.error).toHaveBeenCalledTimes(1)
  expect(console.error).toHaveBeenCalledWith('Service Worker registration failed:', error)
})

it('reports permission denial when the push manager rejects with NotAllowedError in Brave', async () => {
  subscribe.mockRejectedValue(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }))

  await expect(subscribePush()).resolves.toBe('permission_denied')
  expect(isBrave).not.toHaveBeenCalled()
})

it('reports a network error when saving a Brave subscription fails', async () => {
  subscribe.mockResolvedValue({ endpoint: 'https://example.test/push', getKey: () => null })
  createDoc.mockRejectedValue(new Error('Could not save subscription'))

  await expect(subscribePush()).resolves.toBe('network_error')
  expect(createDoc).toHaveBeenCalledTimes(1)
})

it('reports a network error when detecting Brave fails after the push manager rejects', async () => {
  subscribe.mockRejectedValue(new DOMException('Registration failed', 'AbortError'))
  isBrave.mockRejectedValue(new Error('Could not detect Brave'))

  await expect(subscribePush()).resolves.toBe('network_error')
  expect(createDoc).not.toHaveBeenCalled()
})
