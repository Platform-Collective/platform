// SPDX-License-Identifier: EPL-2.0

import type * as ActivityApi from '@hcengineering/activity'
import {
  type AccountUuid,
  AccountRole,
  type Class,
  type Doc,
  type PersonId,
  type Ref,
  setCurrentAccount
} from '@hcengineering/core'
import type * as NotificationApi from '@hcengineering/notification'
import { addLocation } from '@hcengineering/platform'
import type { Location } from '@hcengineering/ui'
import { decodeObjectURI } from '@hcengineering/view'
import { tick, type SvelteComponent } from 'svelte'
import { get, readable, writable } from 'svelte/store'

type ActivityMessage = ActivityApi.ActivityMessage

const { default: activity, activityId } = jest.requireActual<typeof ActivityApi>('@hcengineering/activity')
const { default: notification } = jest.requireActual<typeof NotificationApi>('@hcengineering/notification')

const TARGET = 'comment-15' as Ref<ActivityMessage>
const ISSUE = {
  _id: 'issue' as Ref<Doc>,
  _class: 'tracker:class:Issue' as Ref<Class<Doc>>
}
const SECOND_ISSUE = { _id: 'second-issue' as Ref<Doc>, _class: ISSUE._class }
const OTHER_TARGET = 'comment-3' as Ref<ActivityMessage>
const SECOND_ISSUE_TARGET = 'second-issue-comment-3' as Ref<ActivityMessage>
const CONTEXT = {
  _id: 'context-1' as Ref<NotificationApi.DocNotifyContext>,
  objectId: ISSUE._id,
  objectClass: ISSUE._class
} as unknown as NotificationApi.DocNotifyContext
const SECOND_CONTEXT = {
  _id: 'context-2' as Ref<NotificationApi.DocNotifyContext>,
  objectId: SECOND_ISSUE._id,
  objectClass: SECOND_ISSUE._class
} as unknown as NotificationApi.DocNotifyContext
const NOTIFICATIONS = [
  {
    _id: 'comment-notification',
    _class: notification.class.ActivityInboxNotification,
    docNotifyContext: CONTEXT._id,
    attachedTo: TARGET,
    attachedToClass: activity.class.ActivityMessage
  },
  { _id: 'common-notification', _class: notification.class.CommonInboxNotification, docNotifyContext: CONTEXT._id },
  {
    _id: 'reaction-notification',
    _class: notification.class.ReactionInboxNotification,
    docNotifyContext: CONTEXT._id,
    attachedTo: TARGET,
    attachedToClass: activity.class.ActivityMessage
  },
  {
    _id: 'mention-notification',
    _class: notification.class.MentionInboxNotification,
    docNotifyContext: CONTEXT._id,
    mentionedIn: TARGET,
    mentionedInClass: activity.class.ActivityMessage
  },
  {
    _id: 'description-mention-notification',
    _class: notification.class.MentionInboxNotification,
    docNotifyContext: CONTEXT._id,
    mentionedIn: ISSUE._id,
    mentionedInClass: ISSUE._class
  },
  {
    _id: 'other-comment-notification',
    _class: notification.class.ActivityInboxNotification,
    docNotifyContext: CONTEXT._id,
    attachedTo: OTHER_TARGET,
    attachedToClass: activity.class.ActivityMessage
  },
  {
    _id: 'second-issue-notification',
    _class: notification.class.ActivityInboxNotification,
    docNotifyContext: SECOND_CONTEXT._id,
    attachedTo: SECOND_ISSUE_TARGET,
    attachedToClass: activity.class.ActivityMessage
  }
] as unknown as NotificationApi.InboxNotification[]

const INBOX_ROUTE: Location = { path: ['workbench', 'workspace', 'inbox'] }
const mockLocation = writable<Location>(INBOX_ROUTE)
const mockNavigate = jest.fn((location: Location) => {
  mockLocation.set(location)
  return true
})
const mockCopyLocation = (): Location => {
  const current = get(mockLocation)
  return { path: [...current.path], query: { ...current.query }, fragment: current.fragment }
}

// A card lists at most three notifications, so each check shows only the ones it selects.
const mockNotifications = writable(new Map([[CONTEXT._id, NOTIFICATIONS.slice(0, 1)]]))
const mockFeeds = new Map<string, (messages: unknown[]) => void>()
// While this list exists, message lookups wait in it.
let mockHeldLookups: Array<() => void> | undefined

const mockClient = {
  getHierarchy: () => ({
    getClass: () => ({ extends: undefined }),
    classHierarchyMixin: () => undefined,
    isDerived: (_class: string, base: string) => _class === base
  }),
  getModel: () => ({ findAllSync: () => [] }),
  findAll: async () => [],
  findOne: async (_class: string, query: { _id?: string }) => {
    if (_class === ISSUE._class) return [ISSUE, SECOND_ISSUE].find(({ _id }) => _id === query._id)
    if (_class !== activity.class.ActivityMessage) return undefined
    if (mockHeldLookups !== undefined) {
      await new Promise<void>((resolve) => {
        mockHeldLookups?.push(resolve)
      })
    }
    return { _id: query._id, _class, attachedTo: ISSUE._id, attachedToClass: ISSUE._class }
  },
  apply: () => ({ commit: async () => {} })
}

jest.mock(
  '@hcengineering/presentation',
  () => ({
    createQuery: () => ({
      query: (_class: string, query: { _id?: string, attachedTo?: string }, publish: (rows: unknown[]) => void) => {
        if (_class === ISSUE._class) publish([ISSUE, SECOND_ISSUE].filter(({ _id }) => _id === query._id))
        if (_class === activity.class.ActivityMessage) mockFeeds.set(query.attachedTo ?? '', publish)
        return true
      },
      unsubscribe: () => {}
    }),
    createNotificationsQuery: () => ({ query: () => {}, unsubscribe: () => {} }),
    createNotificationContextsQuery: () => ({
      query: (_query: unknown, publish: (window: unknown) => void) => {
        publish({ getResult: () => [], hasPrevPage: () => false })
      }
    }),
    getClient: () => mockClient,
    getCommunicationClient: () => ({}),
    isSpace: () => false,
    onClient: () => {},
    onCommunicationClient: (callback: () => void) => {
      callback()
    }
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/ui',
  () => {
    const empty = jest.requireActual('./mocks/EmptyMock.svelte').default
    const slot = jest.requireActual('./mocks/SlotMock.svelte').default
    return {
      default: { string: { Back: 'Back' } },
      Button: empty,
      deviceOptionsStore: writable({ navigator: { visible: true, direction: 'vertical', float: false } }),
      get location () {
        return mockLocation
      },
      get resolvedLocationStore () {
        return mockLocation
      },
      locationStorageKeyId: 'location',
      getLocation: mockCopyLocation,
      getCurrentLocation: mockCopyLocation,
      getCurrentResolvedLocation: mockCopyLocation,
      navigate: (location: Location) => mockNavigate(location),
      restoreLocation: () => {},
      closePanel: () => {},
      closePopup: () => {},
      showPopup: () => {},
      getEventPositionElement: () => undefined,
      defineSeparators: () => {},
      resizeObserver: () => ({ destroy: () => {} }),
      Separator: empty,
      Label: empty,
      Loading: empty,
      Spinner: empty,
      CheckBox: empty,
      Grid: slot,
      Lazy: slot,
      Section: jest.requireActual('../../../activity-resources/src/__tests__/mocks/SectionMock.svelte').default,
      Scroller: jest.requireActual('./mocks/ScrollerMock.svelte').default,
      ListView: jest.requireActual('./mocks/ListViewMock.svelte').default,
      Component: jest.requireActual('./mocks/DocumentMock.svelte').default
    }
  },
  { virtual: true }
)

jest.mock(
  '@hcengineering/notification-resources',
  () => {
    const isClass = (name: string) => (value?: { _class: string }) => value?._class === `notification:class:${name}`
    return {
      isActivityNotification: isClass('ActivityInboxNotification'),
      isMentionNotification: isClass('MentionInboxNotification'),
      isReactionNotification: isClass('ReactionInboxNotification'),
      getDisplayInboxData: (data: unknown) => data,
      removeContextNotifications: async () => {},
      InboxNotificationsClientImpl: {
        getClient: () => ({
          contextById: readable(
            new Map([
              [CONTEXT._id, CONTEXT],
              [SECOND_CONTEXT._id, SECOND_CONTEXT]
            ])
          ),
          contextByDoc: readable(
            new Map([
              [ISSUE._id, CONTEXT],
              [SECOND_ISSUE._id, SECOND_CONTEXT]
            ])
          ),
          get inboxNotificationsByContext () {
            return mockNotifications
          },
          activityInboxNotifications: readable([]),
          hasMoreInboxNotifications: readable(false),
          readNotifications: async () => {}
        })
      }
    }
  },
  { virtual: true }
)

// The selection and the feed share the real store.
jest.mock(
  '@hcengineering/activity-resources',
  () => ({
    messageInFocus: jest.requireActual('../../../activity-resources/src/activity').messageInFocus,
    isActivityMessageClass: (_class?: string) => _class === 'activity:class:ActivityMessage'
  }),
  { virtual: true }
)

jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: jest.fn() } }), { virtual: true })
jest.mock('../plugin', () => ({ __esModule: true, default: { string: {} } }))
jest.mock('../components/InboxHeader.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))
jest.mock('../components/InboxCardIcon.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))
jest.mock('../components/InboxCardTitle.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))
jest.mock('../components/ModernNotifications.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))
jest.mock('../components/legacy/LegacyNotification.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))

jest.mock('../../../activity-resources/src/activityMessagesUtils', () => ({
  combineActivityMessages: (messages: unknown[]) => messages,
  sortActivityMessages: (messages: unknown[]) => messages
}))
jest.mock('../../../activity-resources/src/components/ActivityExtension.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))
jest.mock('../../../activity-resources/src/components/ActivityFilter.svelte', () => ({
  default: jest.requireActual('../../../activity-resources/src/__tests__/mocks/ActivityFilterMock.svelte').default
}))
jest.mock('../../../activity-resources/src/components/activity-message/ActivityMessagePresenter.svelte', () => ({
  default: jest.requireActual('../../../activity-resources/src/__tests__/mocks/ActivityMessageMock.svelte').default
}))
jest.mock('../../../activity-resources/src/components/activity-message/ActivityMessageTooltip.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))

let clearMessageInLocation: () => void
let inbox: SvelteComponent | undefined
let scrolledTo: string[] = []

beforeAll(() => {
  setCurrentAccount({
    uuid: 'account' as AccountUuid,
    role: AccountRole.User,
    primarySocialId: 'person' as PersonId,
    socialIds: ['person' as PersonId],
    fullSocialIds: []
  })
  // jsdom has no layout. Recording the rows is all these checks need.
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    configurable: true,
    value: function (this: HTMLElement): void {
      scrolledTo.push(this.id)
    }
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: () => {} })
  const { default: Activity } = jest.requireActual<{ default: typeof SvelteComponent }>(
    '../../../activity-resources/src/components/Activity.svelte'
  )
  addLocation(activityId, async () => ({ default: async () => ({ component: { Activity } }) }))
  ;({ clearMessageInLocation } = jest.requireActual<{ clearMessageInLocation: () => void }>(
    '../../../activity-resources/src/activity'
  ))
})

beforeEach(async () => {
  mockLocation.set(INBOX_ROUTE)
  mockNotifications.set(new Map([[CONTEXT._id, NOTIFICATIONS.slice(0, 1)]]))
  mockFeeds.clear()
  mockHeldLookups = undefined
  scrolledTo = []
  const { default: InboxApplication } = jest.requireActual<{ default: typeof SvelteComponent }>(
    '../components/InboxApplication.svelte'
  )
  inbox = new InboxApplication({ target: document.body, props: {} })
  await settle()
  mockNavigate.mockClear()
})

afterEach(() => {
  inbox?.$destroy()
  inbox = undefined
})

async function settle (): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await tick()
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0)
    })
  }
}

function publishComments (issue = ISSUE): void {
  const publish = mockFeeds.get(issue._id)
  if (publish === undefined) throw new Error('The feed did not ask for messages')
  publish(
    Array.from({ length: 20 }, (_, index) => ({
      _id: `${issue === ISSUE ? '' : `${issue._id}-`}comment-${index}`,
      _class: activity.class.ActivityMessage,
      attachedTo: issue._id,
      createdOn: index * 60_000,
      createdBy: 'person'
    }))
  )
}

async function showNotifications (...ids: string[]): Promise<void> {
  const shown = NOTIFICATIONS.filter(({ _id }) => ids.includes(_id))
  mockNotifications.set(
    new Map(
      [CONTEXT, SECOND_CONTEXT]
        .map(({ _id }) => [_id, shown.filter((it) => it.docNotifyContext === _id)] as const)
        .filter(([, notifications]) => notifications.length > 0)
    )
  )
  await settle()
}

async function selectNotification (id = 'comment-notification'): Promise<void> {
  for (const [context, notifications] of get(mockNotifications)) {
    const index = notifications.findIndex(({ _id }) => _id === id)
    if (index >= 0) {
      document.querySelectorAll<HTMLElement>(`#${context} .notification`)[index].click()
      await settle()
      return
    }
  }
  throw new Error(`The Inbox does not show ${id}`)
}

async function finishLookups (): Promise<void> {
  const held = mockHeldLookups ?? []
  mockHeldLookups = undefined
  for (const finish of held) finish()
  await settle()
}

function address (): { document?: string, message?: string | null } {
  const { path, query } = get(mockLocation)
  return { document: decodeObjectURI(path[3])[0], message: query?.message }
}

async function scrollAway (): Promise<void> {
  document.querySelector('.document')?.dispatchEvent(new Event('wheel'))
  const other = document.body.appendChild(document.createElement('button'))
  other.focus()
  other.remove()
  await settle()
}

function targetRow (): HTMLElement | null {
  return document.getElementById(TARGET)
}

describe('selecting the same Inbox notification again', () => {
  it.each(['comment-notification', 'reaction-notification', 'mention-notification'])(
    'returns to the message of the %s after the reader scrolled away',
    async (id) => {
      await showNotifications(id)
      await selectNotification(id)
      publishComments()
      await settle()
      expect(scrolledTo).toEqual([TARGET])
      await scrollAway()
      expect(document.activeElement).not.toBe(targetRow())

      await selectNotification(id)

      expect(scrolledTo).toEqual([TARGET, TARGET])
      expect(document.activeElement).toBe(targetRow())
      expect(targetRow()?.classList.contains('highlighted')).toBe(true)
    }
  )

  it('jumps once when the notification is selected again before its row arrives', async () => {
    await selectNotification()
    await selectNotification()
    expect(scrolledTo).toEqual([])

    publishComments()
    await settle()

    expect(scrolledTo).toEqual([TARGET])
    expect(document.activeElement).toBe(targetRow())
  })

  it('returns to the message and highlights it again after the highlight was cleared', async () => {
    await selectNotification()
    publishComments()
    await settle()
    clearMessageInLocation()
    await scrollAway()
    expect(targetRow()?.classList.contains('highlighted')).toBe(false)

    await selectNotification()

    expect(scrolledTo).toEqual([TARGET, TARGET])
    expect(targetRow()?.classList.contains('highlighted')).toBe(true)
    expect(get(mockLocation).query?.message).toBe(TARGET)
  })

  it.each(['common-notification', 'description-mention-notification'])(
    'ignores a repeated selection of the %s, which names no message',
    async (id) => {
      await showNotifications(id)
      await selectNotification(id)
      publishComments()
      await settle()
      expect(mockNavigate).toHaveBeenCalledTimes(1)

      await selectNotification(id)

      expect(mockNavigate).toHaveBeenCalledTimes(1)
      expect(scrolledTo).toEqual([])
    }
  )

  it('ignores a repeated selection of the card itself', async () => {
    const card = document.querySelector<HTMLElement>('.inbox-card')
    card?.click()
    await settle()
    expect(mockNavigate).toHaveBeenCalledTimes(1)

    card?.click()
    await settle()

    expect(mockNavigate).toHaveBeenCalledTimes(1)
  })

  it('keeps the reading position when only the address repeats the message', async () => {
    await selectNotification()
    publishComments()
    await settle()
    await scrollAway()

    mockLocation.set(mockCopyLocation())
    await settle()

    expect(scrolledTo).toEqual([TARGET])
  })
})

describe('selecting while the lookup of a reacted message is still running', () => {
  it.each([
    { name: 'the same document', id: 'other-comment-notification', issue: ISSUE, target: OTHER_TARGET },
    { name: 'another document', id: 'second-issue-notification', issue: SECOND_ISSUE, target: SECOND_ISSUE_TARGET }
  ])('keeps a newer selection in $name when the lookup finishes late', async ({ id, issue, target }) => {
    await showNotifications('reaction-notification', id)
    mockHeldLookups = []
    await selectNotification('reaction-notification')
    await selectNotification(id)
    publishComments(issue)
    await settle()

    await finishLookups()

    expect(address()).toEqual({ document: issue._id, message: target })
    expect(scrolledTo).toEqual([target])
    expect(document.activeElement?.id).toBe(target)
  })

  it.each([
    { name: 'the same document', id: 'other-comment-notification', issue: ISSUE, target: OTHER_TARGET },
    { name: 'another document', id: 'second-issue-notification', issue: SECOND_ISSUE, target: SECOND_ISSUE_TARGET }
  ])('keeps a newer selection in $name after the reaction was selected again', async ({ id, issue, target }) => {
    await showNotifications('reaction-notification', id)
    await selectNotification('reaction-notification')
    publishComments()
    await settle()
    mockHeldLookups = []
    await scrollAway()
    await selectNotification('reaction-notification')
    await selectNotification(id)
    publishComments(issue)
    await settle()

    await finishLookups()

    expect(address()).toEqual({ document: issue._id, message: target })
    expect(scrolledTo).toEqual([TARGET, TARGET, target])
    expect(document.activeElement?.id).toBe(target)
  })

  it('opens the reacted message when it is the newer selection', async () => {
    await showNotifications('reaction-notification', 'second-issue-notification')
    await selectNotification('second-issue-notification')
    publishComments(SECOND_ISSUE)
    await settle()
    mockHeldLookups = []
    await selectNotification('reaction-notification')
    expect(address()).toEqual({ document: SECOND_ISSUE._id, message: SECOND_ISSUE_TARGET })

    await finishLookups()
    publishComments()
    await settle()

    expect(address()).toEqual({ document: ISSUE._id, message: TARGET })
    expect(scrolledTo).toEqual([SECOND_ISSUE_TARGET, TARGET])
  })

  it('jumps once when the row arrives between a repeated selection and a late lookup', async () => {
    await showNotifications('reaction-notification')
    await selectNotification('reaction-notification')
    mockHeldLookups = []
    await selectNotification('reaction-notification')
    publishComments()
    await settle()
    expect(scrolledTo).toEqual([TARGET])

    await finishLookups()

    expect(address()).toEqual({ document: ISSUE._id, message: TARGET })
    expect(scrolledTo).toEqual([TARGET])
  })

  it('jumps once when the reaction is selected again before its first lookup finishes', async () => {
    await showNotifications('common-notification', 'reaction-notification')
    await selectNotification('common-notification')
    publishComments()
    await settle()
    mockHeldLookups = []
    await selectNotification('reaction-notification')
    await selectNotification('reaction-notification')

    await finishLookups()

    expect(address()).toEqual({ document: ISSUE._id, message: TARGET })
    expect(scrolledTo).toEqual([TARGET])
  })

  it('keeps a newer selection of the card when the lookup finishes late', async () => {
    await showNotifications('reaction-notification', 'second-issue-notification')
    mockHeldLookups = []
    await selectNotification('reaction-notification')
    document.getElementById(SECOND_CONTEXT._id)?.click()
    await settle()

    await finishLookups()

    expect(address()).toEqual({ document: SECOND_ISSUE._id, message: null })
    expect(scrolledTo).toEqual([])
  })
})
