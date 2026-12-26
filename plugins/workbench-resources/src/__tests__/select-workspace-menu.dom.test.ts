/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0
// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- The component runtime reads source files.
/// <reference types="node" />

import { resolve } from 'node:path'
import type { Location } from '@hcengineering/ui'
import * as browserLocation from '@hcengineering/ui/src/location'
import type * as SvelteStore from 'svelte/store'

interface MountedComponent {
  $destroy: () => void
}

type ComponentConstructor = new (options: { target: HTMLElement }) => MountedComponent

const { componentRuntime } = require('../../../../packages/ui/src/__test__/svelte-component') as {
  componentRuntime: () => {
    modules: Map<string, unknown>
    load: (filename: string) => Record<string, unknown>
    evaluate: (source: string, filename: string) => Record<string, unknown>
    tick: () => Promise<void>
  }
}

const navigate = jest.fn()
const directLink: Location = {
  path: ['workbench', 'current-workspace', 'tracker', 'old-project', 'issues'],
  fragment: 'issue|KR-1|tracker:class:Issue'
}
let component: MountedComponent | undefined

async function settle (tick: () => Promise<void>): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  await tick()
  await tick()
}

afterEach(() => {
  component?.$destroy()
  component = undefined
  document.body.replaceChildren()
  localStorage.clear()
  jest.clearAllMocks()
})

test.each([false, true])('restores a workspace location (start with a direct link: %s)', async (fromDirectLink) => {
  let currentLocation = directLink
  navigate.mockImplementation((destination: Location) => {
    currentLocation = destination
  })
  const remembered: Location = {
    path: ['workbench', 'target-workspace', 'tracker', 'project-a', 'issues'],
    fragment: 'issue|KR-2|tracker:class:Issue'
  }
  if (!fromDirectLink) {
    localStorage.setItem('platform_last_loc_target-workspace', JSON.stringify(remembered))
  }
  const { writable } = jest.requireActual<typeof SvelteStore>('svelte/store')
  const runtime = componentRuntime()
  const empty = runtime.evaluate('', 'empty.svelte').default
  const workspaces = [
    {
      uuid: 'current',
      name: 'Current Workspace',
      url: 'current-workspace',
      lastVisit: 2,
      mode: 'active'
    },
    {
      uuid: 'target',
      name: 'Target Workspace',
      url: 'target-workspace',
      lastVisit: 1,
      mode: 'active'
    }
  ]

  runtime.modules.set('@hcengineering/analytics', { Analytics: { handleError: jest.fn() } })
  runtime.modules.set('@hcengineering/contact', { default: { icon: { Person: 'person' } } })
  runtime.modules.set('@hcengineering/core', {
    isArchivingMode: () => false,
    systemAccountUuid: 'system'
  })
  runtime.modules.set('@hcengineering/login', {
    default: {
      function: { GetWorkspaces: 'getWorkspaces' },
      metadata: { LoginEndpoint: 'endpoint' },
      string: { SelectWorkspace: 'Select workspace' }
    }
  })
  runtime.modules.set('@hcengineering/platform', {
    getMetadata: () => '',
    getResource: async () => async () => workspaces
  })
  runtime.modules.set('@hcengineering/presentation', {
    default: { metadata: { Token: 'token' }, string: { Archived: 'Archived' } },
    createQuery: () => ({ query: jest.fn() }),
    decodeTokenPayload: () => ({ workspace: 'current-workspace' }),
    getFileUrl: (file: string) => file,
    getWorkspaceAvatarUrl: () => undefined,
    hasResource: () => false,
    isAdminUser: () => false,
    withBlobVersion: (url: string) => url,
    workspaceLogoBlobId: 'logo'
  })
  runtime.modules.set('@hcengineering/rating', {
    default: { class: { PersonRating: 'rating' }, component: { RatingRing: 'ring' } }
  })
  runtime.modules.set('@hcengineering/setting', {
    default: {
      class: { WorkspaceSetting: 'setting' },
      ids: { WorkspaceSetting: 'setting' }
    }
  })
  runtime.modules.set('@hcengineering/ui', {
    ...browserLocation,
    default: { string: { DaysShort: 'Days short' } },
    closePopup: jest.fn(),
    Component: empty,
    fetchMetadataLocalStorage: () => '',
    getCurrentLocation: () => currentLocation,
    getWorkspaceLastVisitDays: () => undefined,
    Icon: empty,
    IconCheck: empty,
    Label: empty,
    Loading: empty,
    locationStorageKeyId: 'platform_last_loc',
    locationToUrl: (location: Location) => `/${location.path.join('/')}`,
    matchWorkspaceSearch: () => true,
    navigate,
    resolvedLocationStore: writable(currentLocation),
    SearchEdit: empty,
    ticker: writable(0),
    WORKSPACE_SEARCH_THRESHOLD: 10,
    WorkspaceAvatar: empty
  })
  runtime.modules.set('@hcengineering/workbench', { workbenchId: 'workbench' })
  runtime.modules.set('../plugin', {
    default: { string: { FailedToLoadWorkspaces: 'Failed', NoWorkspacesFound: 'Empty' } }
  })
  runtime.modules.set('../utils', {
    currentWorkspaceHasInboxUnread: writable(false),
    workspacesStore: writable([])
  })
  globalThis.fetch = jest.fn(async () => ({ json: async () => ({}) })) as unknown as typeof fetch

  const SelectWorkspaceMenu = runtime.load(resolve(__dirname, '../components/SelectWorkspaceMenu.svelte'))
    .default as ComponentConstructor
  component = new SelectWorkspaceMenu({ target: document.body })
  await settle(runtime.tick)

  const entries = document.querySelectorAll<HTMLButtonElement>('.ap-menuItem')
  expect(entries).toHaveLength(2)
  const targetEntry = Array.from(entries).find((entry) => entry.textContent?.includes('Target Workspace'))
  expect(targetEntry).toBeDefined()
  targetEntry?.click()
  await settle(runtime.tick)

  if (fromDirectLink) {
    expect(navigate).toHaveBeenLastCalledWith({ path: ['workbench', 'target-workspace'] })
    const originalEntry = Array.from(entries).find((entry) => entry.textContent?.includes('Current Workspace'))
    expect(originalEntry).toBeDefined()
    originalEntry?.click()
    await settle(runtime.tick)
    expect(navigate).toHaveBeenLastCalledWith(directLink)
  } else {
    expect(navigate).toHaveBeenLastCalledWith(remembered)
  }
})
