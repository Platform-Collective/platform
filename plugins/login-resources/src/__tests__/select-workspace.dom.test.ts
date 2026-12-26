/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0
// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- UI TypeScript excludes Node globals by default.
/// <reference types="node" />

import { resolve } from 'node:path'
import type { Location } from '@hcengineering/ui'
import * as utils from '../utils'

interface MountedComponent {
  $destroy: () => void
}
type ComponentConstructor = new (options: { target: HTMLElement, props: Record<string, unknown> }) => MountedComponent

const { componentRuntime } = require('../../../../packages/ui/src/__test__/svelte-component') as {
  componentRuntime: () => {
    modules: Map<string, unknown>
    load: (filename: string) => Record<string, unknown>
    evaluate: (source: string, filename: string) => Record<string, unknown>
  }
}

const mockNavigate = jest.fn()
const mockSelectWorkspace = jest.fn()
const mockGetUserWorkspaces = jest.fn()
let mockLocation: Location

jest.mock('@hcengineering/account-client', () => ({
  getClient: () => ({
    getUserWorkspaces: () => mockGetUserWorkspaces(),
    selectWorkspace: (url: string) => mockSelectWorkspace(url),
    getLoginInfoByToken: async () => ({ account: 'account', name: 'Jane Doe', token: 'token' }),
    isReadOnlyGuest: async () => false,
    getLoginCapabilities: async () => ({ workspaceCreationAllowed: false })
  })
}))
jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleEvent: jest.fn(), handleError: jest.fn() } }))
jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  default: {
    metadata: { Token: 'Token', WorkspaceUuid: 'WorkspaceUuid', WorkspaceDataId: 'WorkspaceDataId' },
    string: {}
  }
}))
jest.mock('@hcengineering/workbench', () => ({ workbenchId: 'workbench', logIn: jest.fn(), logOut: jest.fn() }))
jest.mock('../plugin', () => ({
  __esModule: true,
  default: {
    metadata: { AccountsUrl: 'AccountsUrl', LoginEndpoint: 'e', LoginAccount: 'a', LastAccount: 'l' },
    string: {},
    status: { ConnectingToServer: 'ConnectingToServer' }
  }
}))
jest.mock('@hcengineering/ui', () => ({
  getCurrentLocation: () => JSON.parse(JSON.stringify(mockLocation)),
  isSameSegments: (a: Location, b: Location, len = 2) =>
    a.path.slice(0, len).every((segment, index) => segment === b.path[index]),
  locationStorageKeyId: 'platform_last_loc',
  locationToUrl: (location: Location) => '/' + location.path.join('/'),
  navigate: (...args: unknown[]) => mockNavigate(...args),
  setMetadataLocalStorage: jest.fn()
}))

const workspace = (url: string): Record<string, unknown> => ({ uuid: `${url}-uuid`, url, name: url, mode: 'active' })
const target = (path: string[]): string => encodeURIComponent(JSON.stringify({ path }))

function readable<T> (value: T): { subscribe: (run: (value: T) => void) => () => void } {
  return {
    subscribe: (run) => {
      run(value)
      return () => {}
    }
  }
}

// Every page load compiles the components again.
jest.setTimeout(30000)

describe('workspace destination after sign-in', () => {
  let component: MountedComponent | undefined

  async function settle (): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }

  async function signIn (navigateUrl?: string): Promise<void> {
    mockLocation = { path: ['login', 'login'] }
    await utils.doLoginNavigate({ account: 'account', token: 'token' } as any, jest.fn(), navigateUrl)
  }

  async function openSelection (navigateUrl?: string): Promise<HTMLElement[]> {
    mockLocation = { path: ['login', 'selectWorkspace'] }
    const runtime = componentRuntime()
    const empty = runtime.evaluate('', 'empty.svelte').default
    const slot = runtime.evaluate('<div><slot /></div>', 'slot.svelte').default
    runtime.modules.set('@hcengineering/core', jest.requireActual('@hcengineering/core'))
    runtime.modules.set('@hcengineering/platform', jest.requireActual('@hcengineering/platform'))
    runtime.modules.set('@hcengineering/presentation', {
      default: { string: {} },
      NavLink: slot,
      getWorkspaceAvatarUrl: () => undefined,
      reduceCalls: (fn: unknown) => fn
    })
    runtime.modules.set('@hcengineering/ui', {
      default: { string: {} },
      Button: empty,
      Label: empty,
      Scroller: slot,
      SearchEdit: empty,
      Spinner: empty,
      WorkspaceAvatar: empty,
      deviceOptionsStore: readable({ docWidth: 1440 }),
      getWorkspaceLastVisitDays: () => undefined,
      matchWorkspaceSearch: () => true,
      WORKSPACE_SEARCH_THRESHOLD: 10,
      ticker: readable(0)
    })
    runtime.modules.set('@hcengineering/workbench', { logOut: jest.fn() })
    runtime.modules.set('../plugin', { default: { string: {}, status: {} } })
    runtime.modules.set('../utils', utils)
    runtime.modules.set(resolve(__dirname, '../components/StatusControl.svelte'), { default: empty })
    const SelectWorkspace = runtime.load(resolve(__dirname, '../components/SelectWorkspace.svelte'))
      .default as ComponentConstructor
    component = new SelectWorkspace({ target: document.body, props: { navigateUrl } })
    await settle()
    return Array.from(document.querySelectorAll<HTMLElement>('.workspace'))
  }

  beforeEach(() => {
    jest.clearAllMocks()
    localStorage.clear()
    const { setMetadata } = jest.requireActual('@hcengineering/platform')
    setMetadata('Token', 'token')
    mockGetUserWorkspaces.mockImplementation(async () => [workspace('alpha'), workspace('beta')])
    mockSelectWorkspace.mockImplementation(async (url: string) => ({
      account: 'account',
      token: 'token',
      endpoint: 'endpoint',
      workspace: `${url}-uuid`,
      workspaceUrl: url
    }))
  })

  afterEach(() => {
    component?.$destroy()
    component = undefined
    document.body.innerHTML = ''
  })

  it('opens a requested workspace the account can still access', async () => {
    await signIn(target(['workbench', 'beta', 'tracker']))
    expect(mockSelectWorkspace).toHaveBeenCalledWith('beta')
    expect(mockNavigate.mock.calls).toEqual([[{ path: ['workbench', 'beta', 'tracker'] }, false]])
  })

  it.each([
    ['removed workspace', target(['workbench', 'removed', 'tracker'])],
    ['empty value', ''],
    ['value without a path', encodeURIComponent('{}')],
    ['malformed value', '{broken']
  ])('shows the selection when the requested destination is: %s', async (_, navigateUrl) => {
    await signIn(navigateUrl)
    expect(mockSelectWorkspace).not.toHaveBeenCalled()
    expect(mockNavigate).toHaveBeenCalledTimes(1)
    expect(mockNavigate.mock.calls[0][0].path).toEqual(['login', 'selectWorkspace'])

    const [alpha, beta] = await openSelection(navigateUrl)
    expect(alpha.textContent).toContain('alpha')
    beta.click()
    await settle()
    expect(mockNavigate).toHaveBeenLastCalledWith({ path: ['workbench', 'beta'] }, false)
  })

  it('returns to the last location in the selected workspace', async () => {
    localStorage.setItem('platform_last_loc_beta', JSON.stringify({ path: ['workbench', 'beta', 'tracker'] }))
    const [, beta] = await openSelection()
    beta.click()
    await settle()
    expect(mockNavigate).toHaveBeenLastCalledWith({ path: ['workbench', 'beta', 'tracker'] }, false)
  })

  it('opens the only workspace of an account', async () => {
    mockGetUserWorkspaces.mockImplementation(async () => [workspace('alpha')])
    const rows = await openSelection()
    expect(rows).toHaveLength(1)
    rows[0].click()
    await settle()
    expect(mockNavigate).toHaveBeenLastCalledWith({ path: ['workbench', 'alpha'] }, false)
  })

  it.each([
    '',
    'null',
    '{broken',
    '{}',
    '{"path":[]}',
    '{"path":["workbench"]}',
    '{"path":"workbench"}',
    '{"path":["workbench","removed","tracker"]}'
  ])('opens the selected workspace when its last location is %j', async (stored) => {
    localStorage.setItem('platform_last_loc_beta', stored)
    const [, beta] = await openSelection()
    beta.click()
    await settle()
    expect(mockNavigate.mock.calls).toEqual([[{ path: ['workbench', 'beta'] }, false]])
  })
})
