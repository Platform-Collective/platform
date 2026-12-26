// SPDX-License-Identifier: EPL-2.0

import { getClient as getAccountClient } from '@hcengineering/account-client'
import client, { type ClientFactoryOptions } from '@hcengineering/client'
import login from '@hcengineering/login'
import platform, { getMetadata, getResource, setMetadata } from '@hcengineering/platform'
import presentation, { closeClient } from '@hcengineering/presentation'
import { getCurrentLocation, navigate } from '@hcengineering/ui'
import { connect, disconnect } from '../connect'
import { logOut } from '../utils'

interface MockContext {
  metrics: Record<string, unknown>
  with: <T>(
    name: string,
    options: Record<string, unknown>,
    operation: (context: MockContext) => Promise<T>
  ) => Promise<T>
}

interface MockStore<T> {
  set: (value: T) => void
  update: (updater: (value: T) => T) => void
  subscribe: (run: (value: T) => void) => () => void
}

function mockWritable<T> (initialValue: T): MockStore<T> {
  let value = initialValue
  return {
    set: (newValue: T): void => {
      value = newValue
    },
    update: (updater: (value: T) => T): void => {
      value = updater(value)
    },
    subscribe: (run: (value: T) => void): (() => void) => {
      run(value)
      return () => {}
    }
  }
}

function mockCreateContext (): MockContext {
  const context: MockContext = {
    metrics: {},
    with: async <T> (
      _name: string,
      _options: Record<string, unknown>,
      operation: (context: MockContext) => Promise<T>
    ): Promise<T> => await operation(context)
  }
  return context
}

jest.mock('svelte/store', () => ({
  get: <T> (store: MockStore<T>): T => {
    let current!: T
    const unsubscribe = store.subscribe((value: T) => {
      current = value
    })
    unsubscribe()
    return current
  },
  writable: <T> (initialValue: T): MockStore<T> => mockWritable(initialValue),
  derived: (): MockStore<undefined> => mockWritable(undefined)
}))
jest.mock('@hcengineering/account-client', () => ({ getClient: jest.fn() }))
jest.mock('@hcengineering/analytics', () => ({
  Analytics: {
    handleError: jest.fn(),
    handleEvent: jest.fn(),
    setUser: jest.fn(),
    setWorkspace: jest.fn()
  }
}))
jest.mock('@hcengineering/client', () => ({ __esModule: true, default: { function: { GetClient: 'get-client' } } }))
jest.mock('@hcengineering/contact', () => ({
  __esModule: true,
  default: { class: { PersonSpace: 'person-space' } },
  ensureEmployee: jest.fn(),
  setCurrentEmployee: jest.fn(),
  setCurrentEmployeeSpace: jest.fn()
}))
jest.mock('@hcengineering/core', () => ({
  __esModule: true,
  default: { class: { Version: 'version' }, employee: { System: 'system' } },
  AccountRole: { Admin: 'ADMIN', ReadOnlyGuest: 'READONLYGUEST', DocGuest: 'DocGuest', Guest: 'GUEST' },
  ClientConnectEvent: { Connected: 'connected', Reconnected: 'reconnected', Refresh: 'refresh' },
  concatLink: (base: string, path: string): string => `${base}${path}`,
  getCurrentAccount: jest.fn(),
  hasAccountRole: jest.fn(() => false),
  isWorkspaceCreating: jest.fn(() => false),
  metricsToString: jest.fn(() => ''),
  pickPrimarySocialId: jest.fn(() => ({ _id: 'primary-social' })),
  platformNow: jest.fn(() => Date.now()),
  setCurrentAccount: jest.fn(),
  setCurrentEmployee: jest.fn(),
  SocialIdType: { EMAIL: 'email', GOOGLE: 'google', GITHUB: 'github' },
  versionToString: jest.fn(() => '')
}))
jest.mock('@hcengineering/login', () => ({
  __esModule: true,
  default: {
    function: { SelectWorkspace: 'select-workspace', FetchWorkspace: 'fetch-workspace' },
    metadata: {
      AccountsUrl: 'accounts-url',
      LoginAccount: 'login-account',
      LoginEndpoint: 'login-endpoint',
      TransactorOverride: 'transactor-override'
    },
    string: {},
    status: {}
  },
  loginId: 'login'
}))
jest.mock('@hcengineering/platform', () => {
  const metadata = new Map<string, unknown>()
  return {
    __esModule: true,
    default: {
      status: { SystemAccount: 'system-account', RegularAccount: 'regular-account', Unauthorized: 'unauthorized' }
    },
    broadcastEvent: jest.fn(async () => {}),
    getMetadata: jest.fn((key: string) => metadata.get(key)),
    getResource: jest.fn(),
    OK: {},
    PlatformEvent: 'platform-event',
    setMetadata: jest.fn((key: string, value: unknown) => {
      if (value === null || value === undefined) metadata.delete(key)
      else metadata.set(key, value)
    }),
    setPlatformStatus: jest.fn(async () => {}),
    Severity: { INFO: 'info' },
    Status: jest.fn(),
    translateCB: jest.fn()
  }
})
jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  default: {
    metadata: {
      Token: 'token',
      WorkspaceUuid: 'workspace-uuid',
      WorkspaceName: 'workspace-name',
      Endpoint: 'endpoint',
      WorkspaceDataId: 'workspace-data-id',
      SessionId: 'session-id',
      FrontVersion: 'front-version',
      FrontUrl: 'front-url',
      ModelVersion: 'model-version'
    }
  },
  clearWorkspaceFaviconCache: jest.fn(),
  closeClient: jest.fn(async () => {}),
  decodeTokenPayload: jest.fn((token: string) => mockTokenPayloads[token] ?? {}),
  getClient: jest.fn(),
  loadServerConfig: jest.fn(),
  purgeClient: jest.fn(async () => {}),
  purgeCommunicationClient: jest.fn(async () => {}),
  refreshClient: jest.fn(async () => {}),
  refreshCommunicationClient: jest.fn(async () => {}),
  setDraftScope: jest.fn(),
  setClient: jest.fn(async () => {}),
  setCommunicationClient: jest.fn(async () => {}),
  setPresentationCookie: jest.fn(),
  uiContext: { newChild: jest.fn(() => mockCreateContext()) },
  upgradeDownloadProgress: mockWritable(-1)
}))
jest.mock('@hcengineering/ui', () => ({
  addNotification: jest.fn(),
  closePanel: jest.fn(),
  desktopPlatform: false,
  getCurrentLocation: jest.fn(),
  location: mockWritable({ path: [] }),
  locationStorageKeyId: 'location',
  navigate: jest.fn(),
  NotificationSeverity: { Warning: 'warning' },
  setMetadataLocalStorage: jest.fn(),
  themeStore: mockWritable({ language: 'en' })
}))
jest.mock('@hcengineering/view', () => ({ __esModule: true, default: {} }))
jest.mock('@hcengineering/view-resources', () => ({
  allowGuestSignUpStore: mockWritable(false),
  SimpleNotification: {}
}))
jest.mock('@hcengineering/workbench', () => ({
  __esModule: true,
  default: {},
  WorkbenchEvents: { Connect: 'connect' }
}))
jest.mock('../plugin', () => ({
  __esModule: true,
  default: {
    event: { NotifyConnection: 'notify-connection' },
    string: { SessionExpiryWarning: 'expiry-warning', SessionExpiryWarningDescription: 'expiry-description' }
  }
}))

const mockTokenPayloads: Record<string, { exp?: number, extra?: Record<string, string> }> = {}

const selectWorkspace = jest.fn()
let clientOptions: ClientFactoryOptions | undefined
let finishCookieDeletion: () => void = () => {}
const deleteCookie = jest.fn(async () => {
  await new Promise<void>((resolve) => {
    finishCookieDeletion = resolve
  })
})

describe('logout entry points with a pending DELETE /cookie', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const now = Math.floor(Date.now() / 1000)
    mockTokenPayloads['oidc-token'] = { exp: now + 3600, extra: { authMethod: 'oidc' } }
    mockTokenPayloads['password-token'] = { extra: {} }
    clientOptions = undefined
    Object.assign(globalThis, { document: { title: '' } })
    setMetadata(presentation.metadata.Token, null)
    setMetadata(login.metadata.AccountsUrl, 'https://accounts.example.test')
    jest.mocked(getCurrentLocation).mockReturnValue({ path: ['workbench', 'workspace'] })
    jest.mocked(getResource).mockImplementation(async (resource) => {
      if (resource === login.function.SelectWorkspace) return selectWorkspace as never
      if (resource === login.function.FetchWorkspace) {
        return async () => [{}, { url: 'workspace', uuid: 'workspace-id' }, true]
      }
      if (resource === client.function.GetClient) {
        return async (_token: string, _endpoint: string, options: ClientFactoryOptions) => {
          clientOptions = options
          return { close: jest.fn(async () => {}), findOne: jest.fn(async () => undefined) }
        }
      }
      throw new Error(`Unexpected resource: ${resource}`)
    })
    jest.mocked(getAccountClient).mockReturnValue({
      deleteCookie,
      getSocialIds: jest.fn(async () => [{ _id: 'social-id', type: 'email', key: 'user@example.com' }])
    } as unknown as ReturnType<typeof getAccountClient>)
  })

  afterEach(async () => {
    await disconnect()
    finishCookieDeletion()
    await jest.runOnlyPendingTimersAsync()
    jest.useRealTimers()
  })

  test('a rejected workspace selection at startup with only the account cookie clears local state in time', async () => {
    // Startup without a workspace token: the account-service rejects the cookie-based selection.
    selectWorkspace.mockResolvedValue([{}, null, true])
    const connected = jest.fn()
    void connect('Platform').then(connected)

    await jest.advanceTimersByTimeAsync(1000)

    expect(deleteCookie).toHaveBeenCalledTimes(1)
    expect(connected).toHaveBeenCalledTimes(1)
    expect(setMetadata).toHaveBeenCalledWith(presentation.metadata.Token, null)
    expect(closeClient).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith({ path: ['login'] })
  })

  test('a rejected workspace selection with a bounded OIDC token clears local state in time', async () => {
    setMetadata(presentation.metadata.Token, 'oidc-token')
    selectWorkspace.mockResolvedValue([{}, null, true])
    const connected = jest.fn()
    void connect('Platform').then(connected)

    await jest.advanceTimersByTimeAsync(1000)

    expect(connected).toHaveBeenCalledTimes(1)
    expect(getMetadata(presentation.metadata.Token)).toBeUndefined()
    expect(closeClient).toHaveBeenCalledTimes(1)
  })

  test('account menu logout of a bounded OIDC session clears credentials and closes the client in time', async () => {
    setMetadata(presentation.metadata.Token, 'oidc-token')
    const loggedOut = jest.fn()
    void logOut().then(loggedOut)

    await jest.advanceTimersByTimeAsync(1000)

    expect(deleteCookie).toHaveBeenCalledTimes(1)
    expect(loggedOut).toHaveBeenCalledTimes(1)
    expect(getMetadata(presentation.metadata.Token)).toBeUndefined()
    expect(closeClient).toHaveBeenCalledTimes(1)
  })

  test('an unauthorized websocket clears a bounded OIDC session and closes the client in time', async () => {
    setMetadata(presentation.metadata.Token, 'oidc-token')
    selectWorkspace.mockResolvedValue([
      {},
      {
        token: 'oidc-token',
        workspace: 'workspace-id',
        workspaceUrl: 'workspace',
        endpoint: 'wss://workspace.example.test',
        account: 'account-id',
        role: 'ADMIN'
      },
      true
    ])
    await connect('Platform')

    expect(clientOptions?.onError).toBeDefined()
    clientOptions?.onError?.(platform.status.Unauthorized)
    await jest.advanceTimersByTimeAsync(1000)

    expect(deleteCookie).toHaveBeenCalledTimes(1)
    expect(getMetadata(presentation.metadata.Token)).toBeUndefined()
    expect(closeClient).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith({ path: ['login'], query: {} })
  })

  test('ordinary logout of an unbounded session still waits for cookie deletion', async () => {
    setMetadata(presentation.metadata.Token, 'password-token')
    const loggedOut = jest.fn()
    const logout = logOut().then(loggedOut)

    await jest.advanceTimersByTimeAsync(5000)
    expect(loggedOut).not.toHaveBeenCalled()
    expect(closeClient).not.toHaveBeenCalled()

    finishCookieDeletion()
    await logout
    expect(loggedOut).toHaveBeenCalledTimes(1)
    expect(closeClient).toHaveBeenCalledTimes(1)
  })
})
