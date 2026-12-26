// SPDX-License-Identifier: EPL-2.0

import core, {
  AccountRole,
  Hierarchy,
  setCurrentAccount,
  type AccountUuid,
  type PersonId,
  type reduceCalls,
  type Ref
} from '@hcengineering/core'
import type { Asset, IntlString } from '@hcengineering/platform'
import type * as ui from '@hcengineering/ui'
import workbench, { type Application, type WorkbenchTab } from '@hcengineering/workbench'
import * as store from 'svelte/store'

import Workbench from '../components/Workbench.svelte'

const mockQueryCallbacks = new Map<string, (docs: unknown[]) => void>()
const mockUpdate = jest.fn(async () => {})
const mockSelectTab = jest.fn()
const mockNavigate = jest.fn((location: Location, replace?: boolean) => router.navigate(location, replace))
const mockTabId = store.writable<Ref<WorkbenchTab> | undefined>(undefined)
const mockPreviousTabId = store.writable<Ref<WorkbenchTab> | undefined>(undefined)
const mockTabs = store.writable<WorkbenchTab[]>([])

function application (alias: string, hidden: boolean): Application {
  return {
    _id: alias as Ref<Application>,
    _class: workbench.class.Application,
    alias,
    hidden,
    icon: alias as Asset,
    label: alias as IntlString,
    space: core.space.Model,
    modifiedOn: 0,
    modifiedBy: core.account.System
  }
}

const inbox = application('inbox', true)
const tracker = application('tracker', false)
const mockApplications = [inbox, tracker]

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual<Record<string, unknown>>('@hcengineering/platform'),
  broadcastEvent: jest.fn(),
  getMetadata: jest.fn(),
  getResource: async (key: string) => async () => (key.endsWith(':GetWorkspaces') ? [] : undefined),
  translate: async (label: string) => label
}))

jest.mock('@hcengineering/presentation', () => ({
  createQuery: () => ({
    query: (classId: string, _filter: unknown, notify: (docs: unknown[]) => void) => {
      mockQueryCallbacks.set(classId, notify)
    }
  }),
  getClient: () => ({
    getHierarchy: () => new Hierarchy(),
    getModel: () => ({
      findAllSync: (classId: string, query: { hidden?: boolean }) =>
        classId === 'workbench:class:Application'
          ? mockApplications.filter((app) => query.hidden === undefined || query.hidden === app.hidden)
          : []
    }),
    findOne: async (classId: string, query: { alias?: string }) =>
      classId === 'workbench:class:Application' ? mockApplications.find((app) => app.alias === query.alias) : undefined,
    apply: () => ({ update: mockUpdate, commit: async () => ({ result: true }) })
  }),
  isAdminUser: () => false,
  reduceCalls: jest.requireActual<{ reduceCalls: typeof reduceCalls }>('@hcengineering/core').reduceCalls
}))

type Location = ui.Location

type Router = Pick<
  typeof ui,
  | 'getCurrentLocation'
  | 'getLocation'
  | 'isSameSegments'
  | 'location'
  | 'locationStorageKeyId'
  | 'locationToUrl'
  | 'navigate'
>

jest.mock('../../../../packages/ui/src/popups', () => ({ closePopup: jest.fn() }))

jest.mock('@hcengineering/ui', () => {
  const { writable } = jest.requireActual<typeof store>('svelte/store')
  const router = jest.requireActual<Router>('../../../../packages/ui/src/location')
  return {
    ...router,
    deviceOptionsStore: writable({ docWidth: 1440, docHeight: 900, navigator: {} }),
    popupstore: writable([]),
    printModeStore: writable(false),
    resolvedLocationStore: writable({ path: [] }),
    languageStore: writable('en'),
    navigate: (location: Location, replace?: boolean) => mockNavigate(location, replace),
    setResolvedLocation: jest.fn(),
    areLocationsEqual: (left: Location, right: Location) => router.locationToUrl(left) === router.locationToUrl(right),
    closeTooltip: jest.fn(),
    closePopup: jest.fn(),
    closePanel: jest.fn(),
    defineSeparators: jest.fn(),
    pushRootBarComponent: jest.fn()
  }
})

jest.mock('@hcengineering/contact-resources', () => ({
  myEmployeeStore: jest.requireActual<typeof store>('svelte/store').readable(undefined)
}))
jest.mock('@hcengineering/notification-resources', () => ({
  InboxNotificationsClientImpl: {
    createClient: () => {
      const { readable } = jest.requireActual<typeof store>('svelte/store')
      return { inboxNotificationsByContext: readable(new Map()), isLoaded: readable(false) }
    }
  }
}))
jest.mock('@hcengineering/view-resources', () => ({
  migrateViewOpttions: jest.fn(),
  accessDeniedStore: jest.requireActual<typeof store>('svelte/store').writable(false)
}))
jest.mock('../utils', () => {
  const { writable } = jest.requireActual<typeof store>('svelte/store')
  return {
    buildNavModel: async () => undefined,
    currentWorkspaceHasInboxUnread: writable(false),
    isAllowedToRole: () => true,
    workspacesStore: writable([])
  }
})
jest.mock('../sidebar', () => ({
  sidebarStore: jest.requireActual<typeof store>('svelte/store').writable({ variant: 'mini' }),
  SidebarVariant: { MINI: 'mini' },
  syncSidebarState: jest.fn()
}))
jest.mock('../mobile', () => ({ subscribeMobile: jest.fn() }))
jest.mock('../workbench', () => ({
  getTabDataByLocation: async (loc: Location) => ({ name: loc.path[2] ?? 'Workspace' }),
  getTabLocation: (tab: WorkbenchTab) => ({ path: tab.location.slice(1).split('/') }),
  selectTab: (id: Ref<WorkbenchTab>) => mockSelectTab(id),
  syncWorkbenchTab: jest.fn(),
  watchTabDocuments: () => jest.fn(),
  get tabIdStore () {
    return mockTabId
  },
  get prevTabIdStore () {
    return mockPreviousTabId
  },
  get tabsStore () {
    return mockTabs
  }
}))

// These tests exercise Workbench's location and tab effects without mounting the app chrome.
jest.mock('../components/AccountPopup.svelte', () => ({}))
jest.mock('../components/AppItem.svelte', () => ({}))
jest.mock('../components/AppSwitcher.svelte', () => ({}))
jest.mock('../components/Applications.svelte', () => ({}))
jest.mock('../components/Logo.svelte', () => ({}))
jest.mock('../components/WorkspaceFavicon.svelte', () => ({}))
jest.mock('../components/NavFooter.svelte', () => ({}))
jest.mock('../components/NavHeader.svelte', () => ({}))
jest.mock('../components/Navigator.svelte', () => ({}))
jest.mock('../components/SelectWorkspaceMenu.svelte', () => ({}))
jest.mock('../components/SpaceView.svelte', () => ({}))
jest.mock('../components/icons/TopMenu.svelte', () => ({}))
jest.mock('../components/sidebar/Sidebar.svelte', () => ({}))

const router = jest.requireActual<Router>('../../../../packages/ui/src/location')

let component: Workbench

function open (path: string[]): void {
  history.pushState(null, '', router.locationToUrl({ path }))
  window.dispatchEvent(new PopStateEvent('popstate'))
  component = new Workbench({ target: document.body, context: new Map([['theme', { setTheme: jest.fn() }]]) })
}

function reply (classId: string, docs: unknown[] = []): void {
  const callback = mockQueryCallbacks.get(classId)
  if (callback === undefined) throw new Error(`No query for ${classId}`)
  callback(docs)
}

function navigationReady (): void {
  reply(core.class.ModulePermissionGroup)
  reply(workbench.class.HiddenApplication)
  reply(workbench.class.WorkspaceNavigation, [{ startApplication: tracker._id }])
}

async function settle (): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  const person = 'test:person:User' as PersonId
  setCurrentAccount({
    uuid: 'test:account:User' as AccountUuid,
    primarySocialId: person,
    socialIds: [person],
    fullSocialIds: [],
    role: AccountRole.User
  })
  mockPreviousTabId.set(undefined)
  mockTabId.set(undefined)
})

afterEach(() => {
  component?.$destroy()
  mockQueryCallbacks.clear()
  localStorage.clear()
  jest.clearAllMocks()
})

it('restores a previously visited Inbox after navigation queries finish', async () => {
  const storedPath = ['workbench', 'workspace', 'inbox', 'all']
  localStorage.setItem(`${router.locationStorageKeyId}_workspace`, JSON.stringify({ path: storedPath }))
  open(['workbench', 'workspace'])
  await settle()
  expect(mockNavigate).not.toHaveBeenCalled()

  navigationReady()
  await settle()
  expect(router.getLocation().path).toEqual(storedPath)
  expect(mockNavigate).toHaveBeenCalledTimes(1)
})

it('keeps an explicit deep link when the workspace default arrives later', async () => {
  const path = ['workbench', 'workspace', 'inbox', 'all']
  open(path)
  await settle()
  navigationReady()
  await settle()
  expect(router.getLocation().path).toEqual(path)
  expect(mockNavigate).not.toHaveBeenCalled()
})

it('leaves stored tabs intact when they arrive before the workspace start application', async () => {
  open(['workbench', 'workspace'])
  const savedId = 'saved-tracker-tab' as Ref<WorkbenchTab>
  reply(workbench.class.WorkbenchTab, [{ _id: savedId, location: '/workbench/workspace/tracker', isPinned: false }])
  await settle()
  expect(mockUpdate).not.toHaveBeenCalled()
  expect(mockSelectTab).not.toHaveBeenCalled()

  navigationReady()
  await settle()
  expect(mockUpdate).not.toHaveBeenCalled()
  expect(mockSelectTab).toHaveBeenCalledWith(savedId)
})

it.each([
  { name: 'the stored location', storedPath: ['workbench', 'workspace', 'inbox', 'all'] },
  { name: 'the workspace start application', storedPath: undefined }
])('goes Back to the previous page after opening $name', async ({ storedPath }) => {
  const previous = '/workbench/previous/tracker'
  history.pushState(null, '', previous)
  if (storedPath !== undefined) {
    localStorage.setItem(`${router.locationStorageKeyId}_workspace`, JSON.stringify({ path: storedPath }))
  }
  open(['workbench', 'workspace'])
  navigationReady()
  await settle()

  const destination = storedPath ?? ['workbench', 'workspace', 'tracker']
  expect(window.location.pathname).toBe(router.locationToUrl({ path: destination }))

  await new Promise<void>((resolve) => {
    function onPopState (): void {
      resolve()
    }
    window.addEventListener('popstate', onPopState, { once: true })
    history.back()
  })
  expect(window.location.pathname).toBe(previous)
})
