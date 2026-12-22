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
const CONTEXT = {
  _id: 'context-1' as Ref<NotificationApi.DocNotifyContext>,
  objectId: ISSUE._id,
  objectClass: ISSUE._class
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

// A card lists at most three notifications, so each check shows only the one it selects.
const mockNotifications = writable(new Map([[CONTEXT._id, NOTIFICATIONS.slice(0, 1)]]))
let mockPublishMessages: ((messages: unknown[]) => void) | undefined

const mockClient = {
  getHierarchy: () => ({
    getClass: () => ({ extends: undefined }),
    classHierarchyMixin: () => undefined,
    isDerived: (_class: string, base: string) => _class === base
  }),
  getModel: () => ({ findAllSync: () => [] }),
  findAll: async () => [],
  findOne: async (_class: string, query: { _id?: string }) =>
    _class === ISSUE._class && query._id === ISSUE._id ? ISSUE : undefined,
  apply: () => ({ commit: async () => {} })
}

jest.mock(
  '@hcengineering/presentation',
  () => ({
    createQuery: () => ({
      query: (_class: string, _query: unknown, publish: (rows: unknown[]) => void) => {
        if (_class === ISSUE._class) publish([ISSUE])
        if (_class === activity.class.ActivityMessage) mockPublishMessages = publish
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
          contextById: readable(new Map([[CONTEXT._id, CONTEXT]])),
          contextByDoc: readable(new Map([[ISSUE._id, CONTEXT]])),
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
  mockPublishMessages = undefined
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

function publishComments (): void {
  if (mockPublishMessages === undefined) throw new Error('The feed did not ask for messages')
  mockPublishMessages(
    Array.from({ length: 20 }, (_, index) => ({
      _id: `comment-${index}`,
      _class: activity.class.ActivityMessage,
      attachedTo: ISSUE._id,
      createdOn: index * 60_000,
      createdBy: 'person'
    }))
  )
}

async function showNotification (id: string): Promise<void> {
  mockNotifications.set(new Map([[CONTEXT._id, NOTIFICATIONS.filter(({ _id }) => _id === id)]]))
  await settle()
}

async function selectNotification (): Promise<void> {
  const shown = document.querySelectorAll<HTMLElement>('.inbox-card .notification')
  expect(shown).toHaveLength(1)
  shown[0].click()
  await settle()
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
      await showNotification(id)
      await selectNotification()
      publishComments()
      await settle()
      expect(scrolledTo).toEqual([TARGET])
      await scrollAway()
      expect(document.activeElement).not.toBe(targetRow())

      await selectNotification()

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
      await showNotification(id)
      await selectNotification()
      publishComments()
      await settle()
      expect(mockNavigate).toHaveBeenCalledTimes(1)

      await selectNotification()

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
