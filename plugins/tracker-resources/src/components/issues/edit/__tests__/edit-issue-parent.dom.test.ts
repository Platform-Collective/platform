/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { type Class, type Doc, type Ref } from '@hcengineering/core'
import { type Metadata, setMetadata } from '@hcengineering/platform'
import type { Issue } from '@hcengineering/tracker'
import type { Location } from '@hcengineering/ui'
import { tick, type SvelteComponent } from 'svelte'
import { get, readable, writable } from 'svelte/store'

import type * as EditIssueModule from '../EditIssue.svelte'

const ISSUE_CLASS = 'tracker:class:Issue' as Ref<Class<Issue>>

const mockNoParent = 'no-parent' as Ref<Issue>
const PARENT = { _id: 'parent' as Ref<Issue>, identifier: 'WS-12', title: 'Parent issue' }
const GRANDPARENT = { _id: 'grandparent' as Ref<Issue>, identifier: 'WS-24', title: 'Grandparent issue' }
const CHILD = { _id: 'child' as Ref<Issue>, identifier: 'WS-7', title: 'Sub-issue' }

const mockLocation = writable<Location>({ path: ['workbench', 'workspace', 'tracker', CHILD.identifier] })
const mockNavigations: Location[] = []
const mockRequests: MockRequest[] = []
const mockIssues: Issue[] = []
const mockPendingLookups = new Map<string, (value: Issue | undefined) => void>()
let mockDeferLookups = false
const mockClient = {
  findAll: async () => [],
  findOne: async (_class: unknown, query: Record<string, unknown>): Promise<Issue | undefined> => {
    if (mockDeferLookups && typeof query.identifier === 'string') {
      const identifier = query.identifier
      return await new Promise((resolve) => {
        mockPendingLookups.set(identifier, resolve)
      })
    }
    return mockIssues.find((issue) =>
      query.identifier !== undefined ? issue.identifier === query.identifier : issue._id === query._id
    )
  },
  getHierarchy: () => ({
    as: () => ({}),
    getAttribute: () => 'description',
    getClass: () => ({ extends: undefined })
  }),
  getModel: () => ({ findAllSync: () => [] }),
  update: async () => {}
}

jest.mock(
  '@hcengineering/attachment-resources',
  () => ({
    AttachmentStyleBoxCollabEditor: jest.requireActual('./mocks/EmptyMock.svelte').default
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/panel',
  () => ({
    Panel: jest.requireActual('./mocks/PanelMock.svelte').default
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/presentation',
  () => ({
    __esModule: true,
    ActionContext: jest.requireActual('./mocks/EmptyMock.svelte').default,
    NavLink: jest.requireActual('@hcengineering/presentation/src/components/NavLink.svelte').default,
    ComponentExtensions: jest.requireActual('./mocks/EmptyMock.svelte').default,
    contextStore: readable({ getLastContext: () => undefined }),
    createQuery: () => new MockQuery(),
    default: { metadata: {}, string: { AccessDenied: 'Access denied', Saved: 'Saved' } },
    getClient: () => mockClient
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/setting',
  () => ({
    __esModule: true,
    default: { icon: { Setting: 'setting' }, string: { ClassSetting: 'Class settings' } },
    settingId: 'setting'
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/task-resources',
  () => ({
    taskTypeStore: writable(new Map()),
    typeStore: writable(new Map())
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/tracker',
  () => ({
    trackerId: 'tracker',
    TrackerEvents: { IssueParentUnset: 'IssueParentUnset', IssueTitleUpdated: 'IssueTitleUpdated' }
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/task',
  () => ({
    __esModule: true,
    default: { statusCategory: { UnStarted: 'unstarted' } },
    makeRank: () => 'rank'
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/view',
  () => ({
    __esModule: true,
    default: {
      action: { Open: 'open' },
      extensions: { EditDocTitleExtension: 'edit-doc-title' },
      mixin: { ObjectEditorFooter: 'object-editor-footer' }
    }
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/view-resources',
  () => ({
    DocNavLink: jest.requireActual('./mocks/EmptyMock.svelte').default,
    ParentsNavigator: jest.requireActual('./mocks/ParentsNavigatorMock.svelte').default,
    RelationsEditor: jest.requireActual('./mocks/EmptyMock.svelte').default,
    UpDownNavigator: jest.requireActual('./mocks/EmptyMock.svelte').default,
    accessDeniedStore: writable(false),
    restrictionStore: writable({ disableNavigation: false }),
    showMenu: () => {},
    statusStore: readable({ byId: new Map() })
  }),
  { virtual: true }
)

jest.mock('@hcengineering/workbench', () => ({ workbenchId: 'workbench' }), { virtual: true })

jest.mock(
  '@hcengineering/notification-resources',
  () => ({
    InboxNotificationsClientImpl: { getClient: () => ({ readDoc: async () => {} }) }
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/analytics',
  () => ({
    Analytics: { handleEvent: jest.fn(), handleError: jest.fn() }
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/ui',
  () => ({
    __esModule: true,
    default: { metadata: { Routes: 'routes' } },
    Button: jest.requireActual('./mocks/EmptyMock.svelte').default,
    Component: jest.requireActual('./mocks/EmptyMock.svelte').default,
    EditBox: jest.requireActual('./mocks/EditBoxMock.svelte').default,
    FocusHandler: jest.requireActual('./mocks/EmptyMock.svelte').default,
    Icon: jest.requireActual('./mocks/EmptyMock.svelte').default,
    Label: jest.requireActual('./mocks/EmptyMock.svelte').default,
    Spinner: jest.requireActual('./mocks/EmptyMock.svelte').default,
    IconDetails: 'icon-details',
    IconForward: 'icon-forward',
    IconMixin: 'icon-mixin',
    IconMoreH: 'icon-more-h',
    closePopup: () => {},
    closeTooltip: () => {},
    createFocusManager: () => ({}),
    getCurrentResolvedLocation: () => {
      const current = get(mockLocation)
      return { path: [...current.path], query: current.query, fragment: current.fragment }
    },
    getPanelURI: () => '',
    getPlatformColorDef: () => ({ icon: 'color' }),
    parseLocation: (url: URL): Location => ({ path: url.pathname.split('/').slice(1) }),
    navigate: (location: Location) => {
      mockNavigations.push(location)
      mockLocation.set(location)
      return true
    },
    showPopup: () => {},
    themeStore: readable({ dark: false }),
    tooltip: () => {}
  }),
  { virtual: true }
)

// Only the identifiers the view and its parent link read from the plugin are of interest here.
jest.mock('../../../../plugin', () => ({
  __esModule: true,
  default: {
    class: { Issue: ISSUE_CLASS },
    ids: { NoParent: mockNoParent },
    icon: { Parent: 'parent', UnsetParent: 'unset-parent' },
    string: {
      AddParentIssue: 'Add parent issue',
      AllIssues: 'All issues',
      IssueDescriptionPlaceholder: 'Describe the issue',
      IssueTitlePlaceholder: 'Issue title',
      OpenParent: 'Open parent',
      UnsetParentIssue: 'Unset parent issue'
    },
    component: { CreateIssue: 'create-issue' },
    extensions: { EditIssueHeader: 'edit-issue-header', EditIssueTitle: 'edit-issue-title' }
  }
}))

jest.mock('../../../../utils', () => ({
  canEditIssue: async () => false,
  listIssueStatusOrder: []
}))

// The issue view and its parent link are the real components. Everything around them is a stand-in.
jest.mock('../../../SetParentIssueActionPopup.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))
jest.mock('../../../projects/ProjectPresenter.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))
jest.mock('../ControlPanel.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))
jest.mock('../CopyToClipboard.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))
jest.mock('../../HierarchyAddPopup.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))
jest.mock('../../IssueStatusActivity.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))
jest.mock('../../IssueStatusIcon.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))
jest.mock('../SubIssues.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))

interface MockRequest {
  query: Record<string, unknown>
  callback: (rows: unknown[]) => void
}

class MockQuery {
  query (_class: unknown, query: Record<string, unknown>, callback: (rows: unknown[]) => void): undefined {
    mockRequests.push({ query, callback })
    return undefined
  }

  unsubscribe (): void {}
}

interface IssueView {
  target: HTMLElement
  component: SvelteComponent
  open: (identifier: string) => Promise<void>
}

let EditIssue: (typeof EditIssueModule)['default']
const views: SvelteComponent[] = []

function issue (data: { _id: Ref<Issue>, identifier: string, title: string }, attachedTo: Ref<Issue>): Issue {
  return {
    ...data,
    _class: ISSUE_CLASS,
    space: 'workspace',
    attachedTo,
    attachedToClass: ISSUE_CLASS,
    modifiedOn: 0
  } as unknown as Issue
}

mockIssues.push(issue(GRANDPARENT, mockNoParent), issue(PARENT, mockNoParent), issue(CHILD, PARENT._id))

beforeAll(() => {
  EditIssue = jest.requireActual<typeof EditIssueModule>('../EditIssue.svelte').default
})

beforeEach(() => {
  setMetadata('routes' as Metadata<Map<string, string>>, new Map([['workbench', 'workbench']]))
  mockRequests.length = 0
  mockNavigations.length = 0
  jest.replaceProperty(window, 'innerWidth', 390)
})

afterEach(() => {
  for (const component of views.splice(0)) component.$destroy()
  mockDeferLookups = false
  mockPendingLookups.clear()
  jest.restoreAllMocks()
  const parent = mockIssues.find((row) => row._id === PARENT._id)
  if (parent !== undefined) parent.attachedTo = mockNoParent
  mockLocation.set({ path: ['workbench', 'workspace', 'tracker', CHILD.identifier] })
})

async function settle (): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await tick()
    await Promise.resolve()
  }
}

// A view may ask for one document or for a list that contains it.
function matches (request: MockRequest, query: Record<string, unknown>): boolean {
  return Object.entries(query).every(([key, value]) => {
    const requested = request.query[key] as { $in?: unknown[] } | string | undefined
    return typeof requested === 'object' ? requested.$in?.includes(value) === true : requested === value
  })
}

// Waits for the view to ask for the data of a query and answers that request, ignoring earlier requests.
async function deliver (query: Record<string, unknown>, rows: Doc[], since: number): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const index = mockRequests.findIndex((request, at) => at >= since && matches(request, query))
    if (index !== -1) {
      mockRequests[index].callback(rows)
      return
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 5)
    })
  }
  throw new Error(`The issue view did not ask for ${JSON.stringify(query)}`)
}

async function showIssue (identifier: string, since: number): Promise<void> {
  const row = mockIssues.find((candidate) => candidate.identifier === identifier)
  if (row === undefined) throw new Error(`Unknown issue ${identifier}`)
  await deliver({ _id: row._id }, [row], since)
  if (row.attachedTo !== mockNoParent) {
    await deliver(
      { _id: row.attachedTo },
      mockIssues.filter((issue) => issue._id === row.attachedTo),
      since
    )
    await deliver({ attachedTo: row.attachedTo }, [], since)
  }
  await settle()
}

async function openView (identifier: string): Promise<IssueView> {
  const target = document.body.appendChild(document.createElement('div'))
  const component = new EditIssue({ target, props: { _id: identifier, _class: ISSUE_CLASS } })
  views.push(component)
  await showIssue(identifier, 0)
  return {
    target,
    component,
    open: async (next: string): Promise<void> => {
      const since = mockRequests.length
      component.$set({ _id: next })
      await showIssue(next, since)
    }
  }
}

function header (view: IssueView): string | null {
  return view.target.querySelector('.panel-title')?.textContent ?? null
}

function parentLink (view: IssueView): HTMLElement | null {
  return view.target.querySelector<HTMLElement>('.parent-issue')
}

describe('the parent of a sub-issue in the issue view', () => {
  it('shows the opened sub-issue in the header and its parent in the link above the title', async () => {
    const view = await openView(CHILD.identifier)

    expect(header(view)).toContain(CHILD.identifier)
    expect(header(view)).not.toContain(PARENT.identifier)
    const link = parentLink(view)
    expect(link?.textContent).toContain(PARENT.identifier)
    expect(link?.textContent).not.toContain(CHILD.identifier)
    const titleBox = view.target.querySelector('.titleBox')
    if (link === null || titleBox === null) throw new Error('The parent link or the title is missing')
    expect(titleBox.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
  })

  it.each([1200, 390])('shows only the opened issue in the header at %i px', async (width) => {
    jest.replaceProperty(window, 'innerWidth', width)
    const parent = mockIssues.find((row) => row._id === PARENT._id)
    if (parent === undefined) throw new Error('Missing parent fixture')
    parent.attachedTo = GRANDPARENT._id

    const view = await openView(CHILD.identifier)

    expect(header(view)?.replace(/\s+/g, ' ').trim()).toBe(`› ${CHILD.identifier}`)
    expect(parentLink(view)?.textContent).toContain(PARENT.identifier)
  })

  it('keeps the child open when an earlier parent identifier lookup finishes last', async () => {
    const view = await openView(GRANDPARENT.identifier)
    mockDeferLookups = true

    view.component.$set({ _id: PARENT.identifier })
    await settle()
    view.component.$set({ _id: CHILD.identifier })
    await settle()
    const resolveParent = mockPendingLookups.get(PARENT.identifier)
    const resolveChild = mockPendingLookups.get(CHILD.identifier)
    if (resolveParent === undefined || resolveChild === undefined) throw new Error('Missing identifier lookups')

    const since = mockRequests.length
    resolveChild(mockIssues.find((row) => row._id === CHILD._id))
    await showIssue(CHILD.identifier, since)
    expect(header(view)).toContain(CHILD.identifier)

    const afterChild = mockRequests.length
    resolveParent(mockIssues.find((row) => row._id === PARENT._id))
    await settle()
    expect(mockRequests.slice(afterChild).some((request) => matches(request, { _id: PARENT._id }))).toBe(false)
    expect(header(view)).toContain(CHILD.identifier)
  })

  it('opens the parent issue from the link above the title', async () => {
    const view = await openView(CHILD.identifier)
    const link = parentLink(view)
    if (link === null) throw new Error('The sub-issue has no link to its parent')

    link.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await settle()

    expect(mockNavigations).toHaveLength(1)
    expect(mockNavigations[0]?.path).toEqual(['workbench', 'workspace', 'tracker', PARENT.identifier])
  })

  it('keeps the header on the opened issue along the sub-issue, parent and back route', async () => {
    const view = await openView(CHILD.identifier)

    await view.open(PARENT.identifier)
    expect(header(view)).toContain(PARENT.identifier)
    expect(header(view)).not.toContain(CHILD.identifier)
    expect(parentLink(view)).toBeNull()

    await view.open(CHILD.identifier)
    expect(header(view)).toContain(CHILD.identifier)
    expect(header(view)).not.toContain(PARENT.identifier)
    expect(parentLink(view)?.textContent).toContain(PARENT.identifier)
  })
})
