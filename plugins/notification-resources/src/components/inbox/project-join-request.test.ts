/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { tick } from 'svelte'
import type { Doc } from '@hcengineering/core'
import type {
  CommonInboxNotification,
  DisplayActivityInboxNotification,
  DisplayInboxNotification,
  DocNotifyContext
} from '@hcengineering/notification'
import { showPopup } from '@hcengineering/ui'
import DocNotifyContextCard from '../DocNotifyContextCard.svelte'
import InboxNotificationPresenter from './InboxNotificationPresenter.svelte'

const PROJECT_CLASS = 'tracker:class:Project'
const JOIN_REQUEST_CLASS = 'notification:class:SpaceJoinNotification'
const LEGACY_JOIN_REQUEST_CLASS = 'notification:class:ProjectJoinRequestInboxNotification'
const COMMON_CLASS = 'notification:class:CommonInboxNotification'
const ACTIVITY_CLASS = 'notification:class:ActivityInboxNotification'

let queryResult: unknown[] = []

jest.mock(
  '@hcengineering/core',
  () => ({
    AccountRole: { ReadOnlyGuest: 'read-only-guest' },
    getCurrentAccount: jest.fn(() => ({ role: 'user' }))
  }),
  { virtual: true }
)

jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: jest.fn() } }))

jest.mock(
  '@hcengineering/chunter',
  () => ({
    __esModule: true,
    default: { class: { ChatMessage: 'chunter:class:ChatMessage' } }
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/contact-resources',
  () => ({
    getPersonRefsByPersonIds: jest.fn(async () => new Map())
  }),
  { virtual: true }
)

jest.mock('@hcengineering/contact', () => ({}), { virtual: true })

jest.mock(
  '@hcengineering/notification',
  () => ({
    __esModule: true,
    default: {
      action: {
        ArchiveContextNotifications: 'archive',
        ReadNotifyContext: 'read',
        UnReadNotifyContext: 'unread',
        UnarchiveContextNotifications: 'unarchive'
      },
      class: {
        ActivityInboxNotification: 'notification:class:ActivityInboxNotification',
        CommonInboxNotification: 'notification:class:CommonInboxNotification',
        DocNotifyContext: 'notification:class:DocNotifyContext',
        MentionInboxNotification: 'notification:class:MentionInboxNotification',
        ProjectJoinRequestInboxNotification: 'notification:class:ProjectJoinRequestInboxNotification',
        ReactionInboxNotification: 'notification:class:ReactionInboxNotification',
        SpaceJoinNotification: 'notification:class:SpaceJoinNotification'
      },
      mixin: { NotificationContextPresenter: 'notification:mixin:NotificationContextPresenter' },
      string: { NoAccessToObject: 'No access to object' }
    }
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/platform',
  () => ({
    getEmbeddedLabel: (label: string) => label,
    translateCB: (label: string, params: unknown, _language: string, callback: (result: string) => void) => {
      const space = (params as { space?: string } | undefined)?.space ?? ''
      callback(label.replace('{space}', space))
    }
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/theme',
  () => ({
    themeStore: jest.requireActual('svelte/store').writable({ language: 'en' })
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/presentation',
  () => ({
    createQuery: jest.fn(() => ({
      query: jest.fn((_class: string, _query: unknown, callback: (result: unknown[]) => void) => {
        callback(queryResult)
      })
    })),
    getClient: jest.fn(() => ({
      getHierarchy: () => ({
        classHierarchyMixin: jest.fn(() => undefined),
        getClass: jest.fn(() => ({ label: 'Project' })),
        isDerived: jest.fn(
          (actual: string, parent: string) =>
            actual === parent ||
            ((actual === 'notification:class:ProjectJoinRequestInboxNotification' ||
              actual === 'notification:class:SpaceJoinNotification') &&
              parent === 'notification:class:CommonInboxNotification')
        )
      })
    }))
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/ui',
  () => ({
    ButtonIcon: jest.requireActual('../../../../../packages/ui/src/components/ButtonIcon.svelte').default,
    CheckBox: jest.requireActual('../../../../../packages/ui/src/components/CheckBox.svelte').default,
    Component: jest.requireActual('./test-mocks/EmptyMock.svelte').default,
    IconMoreV: 'more',
    Label: jest.requireActual('./test-mocks/LabelMock.svelte').default,
    Loading: jest.requireActual('./test-mocks/EmptyMock.svelte').default,
    showPopup: jest.fn(),
    Spinner: jest.requireActual('./test-mocks/EmptyMock.svelte').default,
    themeStore: jest.requireActual('svelte/store').writable({ language: 'en' })
  }),
  { virtual: true }
)

jest.mock('../../../../../packages/ui/src/focus', () => ({
  registerFocus: () => ({ idx: -1, focusManager: undefined })
}))

jest.mock('../../../../../packages/ui/src/tooltips', () => ({
  tooltip: () => ({ destroy: jest.fn() })
}))

jest.mock('../../../../../packages/ui/src/components/Icon.svelte', () => ({
  __esModule: true,
  default: jest.requireActual('./test-mocks/EmptyMock.svelte').default
}))

jest.mock('../../../../../packages/ui/src/components/Spinner.svelte', () => ({
  __esModule: true,
  default: jest.requireActual('./test-mocks/EmptyMock.svelte').default
}))

jest.mock(
  '@hcengineering/view-resources',
  () => ({
    getDocIdentifier: jest.fn(async () => 'PROJECT-1'),
    getDocTitle: jest.fn(async () => 'Project'),
    Menu: jest.requireActual('./test-mocks/EmptyMock.svelte').default
  }),
  { virtual: true }
)

jest.mock('../../utils', () => ({
  isActivityNotification: jest.fn(() => false),
  isMentionNotification: jest.fn(() => false)
}))

jest.mock('../NotifyContextIcon.svelte', () => ({
  __esModule: true,
  default: jest.requireActual('./test-mocks/EmptyMock.svelte').default
}))

jest.mock('./ActivityInboxNotificationPresenter.svelte', () => ({
  __esModule: true,
  default: jest.requireActual('./test-mocks/ActivityNotificationMock.svelte').default
}))

jest.mock('./MentionInboxNotificationPresenter.svelte', () => ({
  __esModule: true,
  default: jest.requireActual('./test-mocks/EmptyMock.svelte').default
}))

jest.mock('./ReactionInboxNotificationPresenter.svelte', () => ({
  __esModule: true,
  default: jest.requireActual('./test-mocks/EmptyMock.svelte').default
}))

jest.mock(
  '@hcengineering/activity-resources',
  () => ({
    BasePreview: jest.requireActual('./test-mocks/BasePreviewMock.svelte').default
  }),
  { virtual: true }
)

interface MountedComponent {
  $destroy: () => void
}

const mounted: MountedComponent[] = []

function joinRequest (fields: Record<string, unknown> = {}): CommonInboxNotification {
  const value: unknown = {
    _id: 'join-request-1',
    _class: JOIN_REQUEST_CLASS,
    space: 'person-space',
    modifiedOn: 1,
    modifiedBy: 'account-1',
    createdOn: 1,
    createdBy: 'account-1',
    user: 'account-1',
    isViewed: false,
    docNotifyContext: 'context-1',
    objectId: 'project-1',
    objectClass: PROJECT_CLASS,
    archived: false,
    messageHtml: 'Request to join Project',
    ...fields
  }
  return value as CommonInboxNotification
}

function commonNotification (fields: Record<string, unknown> = {}): CommonInboxNotification {
  return joinRequest({ _id: 'legacy-1', _class: COMMON_CLASS, messageHtml: 'Legacy message', ...fields })
}

function unrelatedNotifications (): CommonInboxNotification[] {
  return ['Unrelated one', 'Unrelated two', 'Unrelated three'].map((messageHtml, index) =>
    commonNotification({ _id: `legacy-${index + 1}`, messageHtml })
  )
}

function loadedProject (): Doc {
  const value: unknown = {
    _id: 'project-1',
    _class: PROJECT_CLASS,
    space: 'project-space',
    modifiedOn: 1,
    modifiedBy: 'account-1'
  }
  return value as Doc
}

function activityNotification (): DisplayActivityInboxNotification {
  const value: unknown = {
    ...joinRequest({ _id: 'activity-1', _class: ACTIVITY_CLASS }),
    attachedTo: 'message-1',
    attachedToClass: 'activity:class:ActivityMessage',
    combinedIds: [],
    combinedMessages: []
  }
  return value as DisplayActivityInboxNotification
}

function context (): DocNotifyContext {
  const value: unknown = {
    _id: 'context-1',
    _class: 'notification:class:DocNotifyContext',
    space: 'person-space',
    modifiedOn: 1,
    modifiedBy: 'account-1',
    user: 'account-1',
    objectId: 'project-1',
    objectClass: PROJECT_CLASS,
    objectSpace: 'project-space',
    isPinned: false,
    hidden: false
  }
  return value as DocNotifyContext
}

async function settle (): Promise<void> {
  await tick()
  await Promise.resolve()
  await tick()
}

function target (): HTMLDivElement {
  const element = document.createElement('div')
  document.body.appendChild(element)
  return element
}

async function mountPresenterWithComponent (value: DisplayInboxNotification): Promise<{
  element: HTMLDivElement
  component: InboxNotificationPresenter
}> {
  const element = target()
  const component = new InboxNotificationPresenter({
    target: element,
    props: { value, object: undefined }
  })
  mounted.push(component)
  await settle()
  return { element, component }
}

async function mountPresenter (value: DisplayInboxNotification): Promise<HTMLDivElement> {
  return (await mountPresenterWithComponent(value)).element
}

async function mountCard (
  value: DisplayInboxNotification | DisplayInboxNotification[],
  width = 1280,
  object?: Doc
): Promise<{
  element: HTMLDivElement
  component: DocNotifyContextCard
}> {
  window.innerWidth = width
  queryResult = object === undefined ? [] : [object]
  const element = target()
  const component = new DocNotifyContextCard({
    target: element,
    props: { value: context(), notifications: Array.isArray(value) ? value : [value] }
  })
  mounted.push(component)
  await settle()
  return { element, component }
}

afterEach(() => {
  mounted.splice(0).forEach((component) => {
    component.$destroy()
  })
  document.body.innerHTML = ''
  jest.clearAllMocks()
})

test('renders a supplied space join request with its intlParams', async () => {
  const element = await mountPresenter(
    joinRequest({
      message: 'Request to join {space}',
      messageHtml: undefined,
      props: { space: 'Wrong project' },
      intlParams: { space: 'Project Alpha' }
    })
  )

  expect(element.querySelector('.common-notification .message')?.textContent).toBe('Request to join Project Alpha')
})

test('uses legacy message parameters when a space join request has no intlParams', async () => {
  const element = await mountPresenter(
    joinRequest({
      message: 'Request to join {space}',
      messageHtml: undefined,
      props: { space: 'Project Alpha' }
    })
  )

  expect(element.querySelector('.common-notification .message')?.textContent).toBe('Request to join Project Alpha')
})

test('preserves pre-rendered messageHtml for a supplied space join request', async () => {
  const element = await mountPresenter(
    joinRequest({
      message: 'Request to join {space}',
      messageHtml: 'Request to join Project Beta',
      intlParams: { space: 'Project Alpha' }
    })
  )

  expect(element.querySelector('.common-notification .message')?.textContent).toBe('Request to join Project Beta')
})

test('forwards clicks from a supplied space join request', async () => {
  const { element, component } = await mountPresenterWithComponent(joinRequest())
  const clicked = jest.fn()
  component.$on('click', clicked)

  element.querySelector('.common-notification')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))

  expect(clicked).toHaveBeenCalledTimes(1)
})

test('keeps activity notifications on their existing presenter', async () => {
  const element = await mountPresenter(activityNotification())

  expect(element.querySelector('.activity-notification')?.textContent).toBe('Activity activity-1')
  expect(element.querySelector('.common-notification')).toBeNull()
})

test('shows the supplied project name, translated request and standard actions without a loaded project', async () => {
  const { element } = await mountCard(
    joinRequest({
      message: 'Request to join {space}',
      messageHtml: undefined,
      props: { space: 'Wrong project' },
      intlParams: { space: 'Project Alpha' }
    })
  )

  expect(element.querySelector('.labels')?.textContent?.trim()).toBe('Project Alpha')
  expect(element.querySelector('.labels .title')?.getAttribute('title')).toBe('Project Alpha')
  expect(element.querySelector('.common-notification .message')?.textContent).toBe('Request to join Project Alpha')
  expect(element.querySelector('input[type="checkbox"]')).not.toBeNull()
  expect(element.querySelector('.hulyButton')).not.toBeNull()
  expect(element.textContent).not.toContain('No access to object')
})

test('falls back to the class label when the supplied project name is missing', async () => {
  const { element } = await mountCard(joinRequest())

  expect(element.querySelector('.labels')?.textContent?.trim()).toBe('Project')
  expect(element.querySelector('.common-notification .message')?.textContent).toBe('Request to join Project')
  expect(element.querySelector('input[type="checkbox"]')).not.toBeNull()
  expect(element.querySelector('.hulyButton')).not.toBeNull()
  expect(element.textContent).not.toContain('No access to object')
})

test('keeps the useful fallback for an incomplete join request', async () => {
  const { element } = await mountCard(joinRequest({ messageHtml: undefined, header: undefined }))

  expect(element.querySelector('.labels')?.textContent?.trim()).toBe('Project')
  expect(element.querySelector('.common-notification')).not.toBeNull()
  expect(element.querySelector('.common-notification .message')?.textContent).toBe('')
  expect(element.querySelector('input[type="checkbox"]')).not.toBeNull()
})

test('shows only the join request when three unrelated groups precede it without a loaded project', async () => {
  const { element } = await mountCard([...unrelatedNotifications(), joinRequest()])

  expect(element.querySelectorAll('.notification')).toHaveLength(1)
  expect(element.querySelector('.common-notification .message')?.textContent).toBe('Request to join Project')
  expect(element.textContent).not.toContain('Unrelated one')
  expect(element.textContent).not.toContain('Unrelated two')
  expect(element.textContent).not.toContain('Unrelated three')
})

test('retains legacy project join requests and hides unrelated previews without a loaded project', async () => {
  const legacyRequest = joinRequest({ _class: LEGACY_JOIN_REQUEST_CLASS, messageHtml: 'Legacy join request' })
  const unrelated = commonNotification({ messageHtml: 'Unrelated legacy preview' })
  const { element } = await mountCard([unrelated, legacyRequest])

  expect(element.querySelectorAll('.notification')).toHaveLength(1)
  expect(element.querySelector('.common-notification .message')?.textContent).toBe('Legacy join request')
  expect(element.textContent).not.toContain('Unrelated legacy preview')
  expect(element.querySelector('.labels')?.textContent?.trim()).toBe('Project')
})

test('retains normal grouping and slicing with a loaded project', async () => {
  const { element } = await mountCard([...unrelatedNotifications(), joinRequest()], 1280, loadedProject())
  const messages = Array.from(element.querySelectorAll('.common-notification .message')).map((it) => it.textContent)

  expect(messages).toEqual(['Unrelated one', 'Unrelated two', 'Unrelated three'])
  expect(element.querySelectorAll('.notification')).toHaveLength(3)
})

test('retains the legacy no-access presentation for other notifications with a missing object', async () => {
  const { element } = await mountCard(commonNotification())

  expect(element.querySelector('.labels')?.textContent?.trim()).toBe('Project')
  expect(element.textContent).toContain('No access to object')
  expect(element.querySelector('.common-notification')).toBeNull()
})

test('keeps native archive and menu controls focusable and operational at 390 px', async () => {
  const { element, component } = await mountCard(joinRequest(), 390)
  const archived = jest.fn()
  component.$on('archive', archived)

  const archive = element.querySelector<HTMLInputElement>('input[type="checkbox"]')
  expect(archive).not.toBeNull()
  archive?.focus()
  expect(document.activeElement).toBe(archive)
  archive?.click()
  await settle()
  expect(archived).toHaveBeenCalledTimes(1)

  const menu = element.querySelector<HTMLButtonElement>('button.hulyButton')
  expect(menu).not.toBeNull()
  menu?.focus()
  expect(document.activeElement).toBe(menu)
  menu?.click()
  await settle()
  expect(jest.mocked(showPopup)).toHaveBeenCalledTimes(1)
})
