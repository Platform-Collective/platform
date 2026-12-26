/**
 * @jest-environment jsdom
 */
// SPDX-License-Identifier: EPL-2.0

import type { IntlString } from '@hcengineering/platform'
import { translate } from '@hcengineering/platform'
import type { SettingsCategory } from '@hcengineering/setting'
import { createQuery, getClient } from '@hcengineering/presentation'
import { deviceOptionsStore } from '@hcengineering/ui'
import { tick } from 'svelte'
import { get } from 'svelte/store'
import Settings from '../components/Settings.svelte'
import { queryWorkspaceCategories } from '../workspace-categories'

jest.mock('@hcengineering/core', () => ({
  AccountRole: { User: 'user' },
  getCurrentAccount: () => ({}),
  hasAccountRole: () => true
}))
jest.mock('@hcengineering/login', () => ({
  __esModule: true,
  default: { metadata: { HideLocalLogin: 'HideLocalLogin' } },
  loginId: 'login'
}))
jest.mock('@hcengineering/platform', () => ({ getMetadata: jest.fn(), translate: jest.fn() }))
jest.mock('@hcengineering/presentation', () => ({
  createQuery: jest.fn(),
  getClient: jest.fn(),
  isDisabled: () => false
}))
jest.mock('@hcengineering/setting', () => ({
  __esModule: true,
  default: {
    class: { SettingsCategory: 'setting:class:SettingsCategory' },
    ids: { Setting: 'setting:category:Setting' },
    icon: {},
    string: {}
  },
  SettingsEvents: { SignOut: 'SignOut', SelectWorkspace: 'SelectWorkspace', InviteToWorkspace: 'InviteToWorkspace' }
}))
jest.mock('../plugin', () => ({
  __esModule: true,
  default: { ids: { SettingsWidget: 'setting:widget:Settings' }, string: { NoSettingsFound: 'NoSettingsFound' } }
}))
jest.mock('@hcengineering/ui', () => {
  const { writable, readable } = jest.requireActual('svelte/store')
  const stub = jest.requireActual('./fixtures/SettingsUiStub.svelte').default
  return {
    Component: stub,
    Label: stub,
    NavGroup: stub,
    NavItem: stub,
    Scroller: stub,
    Separator: stub,
    defineSeparators: jest.fn(),
    getCurrentResolvedLocation: () => ({ path: ['settings'] }),
    navigate: jest.fn(),
    resolvedLocationStore: readable({ path: ['settings'] }),
    settingsSeparators: [],
    setTreeCollapsed: jest.fn(),
    showPopup: jest.fn(),
    deviceOptionsStore: writable({ navigator: { visible: true, direction: 'horizontal', float: false } }),
    deviceWidths: [512, 768, 1024, 1280]
  }
})
jest.mock('@hcengineering/workbench-resources', () => {
  const { writable } = jest.requireActual('svelte/store')
  const stub = jest.requireActual('./fixtures/SettingsUiStub.svelte').default
  return {
    closeWidget: jest.fn(),
    NavFooter: stub,
    openWidget: jest.fn(),
    minimizeSidebar: jest.fn(),
    sidebarStore: writable({ widget: undefined }),
    logOut: jest.fn()
  }
})
jest.mock('@hcengineering/theme', () => ({
  themeStore: jest.requireActual('svelte/store').writable({ language: 'en' })
}))
jest.mock('@hcengineering/workbench', () => ({
  __esModule: true,
  default: { class: { Widget: 'workbench:class:Widget' } }
}))
jest.mock('@hcengineering/analytics', () => ({
  Analytics: { handleEvent: jest.fn(), logout: jest.fn() }
}))
jest.mock('../components/SettingsSearch.svelte', () => jest.requireActual('./fixtures/SettingsSearchStub.svelte'))
jest.mock('../workspace-categories', () => ({ queryWorkspaceCategories: jest.fn() }))
jest.mock('../store', () => ({
  clearSettingsStore: jest.fn(),
  settingsStore: jest.requireActual('svelte/store').writable({})
}))
jest.mock('../settings-category', () => ({
  ...jest.requireActual('../settings-category'),
  isSettingsCategoryVisible: () => true
}))

const profile = {
  _id: 'setting:category:Profile',
  _class: 'setting:class:SettingsCategory',
  space: 'space',
  modifiedBy: 'account',
  modifiedOn: 0,
  name: 'profile',
  label: 'setting:string:Profile' as IntlString,
  icon: 'icon',
  component: 'Profile',
  role: 'user'
} as unknown as SettingsCategory
const workspace = {
  ...profile,
  _id: 'setting:category:Workspace',
  name: 'workspace',
  label: 'setting:string:Workspace' as IntlString
} as unknown as SettingsCategory
const notifications = {
  ...profile,
  _id: 'setting:category:Notifications',
  name: 'notifications',
  label: 'setting:string:Notifications' as IntlString
} as unknown as SettingsCategory

interface PendingTranslation {
  key: IntlString
  language: string
  resolve: (value: string) => void
}

let pending: PendingTranslation[] = []
let settings: Settings | undefined
let updateSettings: ((categories: SettingsCategory[]) => void) | undefined

async function resolveTranslations (language: string, labels: ReadonlyMap<IntlString, string>): Promise<void> {
  const requests = pending.filter((entry) => entry.language === language)
  pending = pending.filter((entry) => entry.language !== language)
  for (const request of requests) request.resolve(labels.get(request.key) ?? request.key)
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })
  await tick()
}

async function setSearch (value: string): Promise<void> {
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Settings search"]')
  if (input === null) throw new Error('Missing settings search')
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await tick()
}

beforeEach(() => {
  pending = []
  updateSettings = undefined
  jest.clearAllMocks()
  jest.requireMock('@hcengineering/theme').themeStore.set({ language: 'en' })
  jest.mocked(queryWorkspaceCategories).mockImplementation((onResult) => {
    onResult([workspace])
  })
  jest.mocked(createQuery).mockReturnValue({
    query: jest.fn(
      (_class: string, _query: Record<string, unknown>, onResult: (categories: SettingsCategory[]) => void) => {
        updateSettings = onResult
        onResult([profile])
      }
    ),
    unsubscribe: jest.fn()
  } as unknown as ReturnType<typeof createQuery>)
  jest.mocked(getClient).mockReturnValue({
    getModel: () => ({ findAllSync: () => [{ _id: 'setting:widget:Settings' }] })
  } as unknown as ReturnType<typeof getClient>)
  jest.mocked(translate).mockImplementation(
    async (key, _params, language) =>
      await new Promise<string>((resolve) => {
        pending.push({ key, language: language ?? 'en', resolve })
      })
  )
})

afterEach(() => {
  settings?.$destroy()
  settings = undefined
  document.body.replaceChildren()
})

it('ignores translations from an older language request', async () => {
  settings = new Settings({ target: document.body })
  await tick()
  expect(pending.map(({ language }) => language)).toEqual(['en', 'en'])

  jest.requireMock('@hcengineering/theme').themeStore.set({ language: 'fr' })
  await tick()
  expect(pending.map(({ language }) => language)).toEqual(['en', 'en', 'fr', 'fr'])

  await setSearch('profil')
  await resolveTranslations('fr', new Map([[profile.label, 'Profil']]))
  expect(document.querySelector('[data-label="setting:string:Profile"]')).not.toBeNull()
  await setSearch('absent')
  expect(document.querySelector('[data-label="setting:string:Profile"]')).toBeNull()
  await setSearch('profil')

  await resolveTranslations('en', new Map([[profile.label, 'Stale label']]))

  expect(document.querySelector('[data-label="setting:string:Profile"]')).not.toBeNull()
  expect(document.querySelector('[role="status"]')).toBeNull()
})

it('keeps search results filtered while labels reload after a category update', async () => {
  settings = new Settings({ target: document.body })
  await resolveTranslations('en', new Map([[profile.label, 'Profile']]))
  await setSearch('profile')

  if (updateSettings === undefined) throw new Error('Missing settings category update callback')
  updateSettings([profile, notifications])
  await tick()

  expect(document.querySelector('[data-label="setting:string:Profile"]')).not.toBeNull()
  expect(document.querySelector('[data-label="setting:string:Notifications"]')).toBeNull()

  await resolveTranslations('en', new Map([[notifications.label, 'Notifications']]))
  expect(document.querySelector('[data-label="setting:string:Notifications"]')).toBeNull()

  await setSearch('notifications')
  expect(document.querySelector('[data-label="setting:string:Profile"]')).toBeNull()
  expect(document.querySelector('[data-label="setting:string:Notifications"]')).not.toBeNull()
})

it('keeps the navigator closed when settings are destroyed before the delay', () => {
  jest.useFakeTimers()
  deviceOptionsStore.update((options) => ({ ...options, navigator: { ...options.navigator, visible: false } }))
  settings = new Settings({ target: document.body })
  settings.$destroy()
  settings = undefined

  try {
    jest.advanceTimersByTime(500)
    expect(get(deviceOptionsStore).navigator.visible).toBe(false)
  } finally {
    jest.useRealTimers()
  }
})

it('opens the navigator after the delay when settings remain mounted', () => {
  jest.useFakeTimers()
  deviceOptionsStore.update((options) => ({ ...options, navigator: { ...options.navigator, visible: false } }))
  settings = new Settings({ target: document.body })

  try {
    jest.advanceTimersByTime(500)
    expect(get(deviceOptionsStore).navigator.visible).toBe(true)
  } finally {
    settings.$destroy()
    settings = undefined
    jest.useRealTimers()
  }
})
