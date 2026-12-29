/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import activity from '@hcengineering/activity'
import chunter, { type ChatWidgetTab, chunterId } from '@hcengineering/chunter'
import type { Doc } from '@hcengineering/core'
import { draftScopeStore, ScopedDraftController, setDraftScope } from '@hcengineering/presentation'
import { deviceOptionsStore, getCurrentLocation, navigate } from '@hcengineering/ui'
import { encodeObjectURI } from '@hcengineering/view'
import { sidebarStore, SidebarVariant } from '@hcengineering/workbench-resources'
import SidebarExpanded from '@hcengineering/workbench-resources/src/components/sidebar/SidebarExpanded.svelte'
import workbench, { type Widget } from '@hcengineering/workbench'
import { tick } from 'svelte'
import { get } from 'svelte/store'

import config from '../../../../plugin'
import Chat from '../../Chat.svelte'

jest.mock('svelte/store', () => jest.requireActual('../../../../../node_modules/svelte/src/runtime/store/index.js'))
jest.mock('@hcengineering/analytics', () => ({
  Analytics: { handleEvent: jest.fn(), handleError: jest.fn(), navigate: jest.fn() }
}))
jest.mock('@hcengineering/ui', () => {
  const { writable } = jest.requireMock('svelte/store')
  const empty = jest.requireActual('./mocks/Empty.svelte').default
  return {
    ...jest.requireActual('@hcengineering/ui/src/location'),
    deviceOptionsStore: writable({
      isMobile: false,
      isPortrait: false,
      minWidth: false,
      navigator: { visible: false, direction: 'vertical' }
    }),
    resizeObserver: (element: HTMLElement, resize: (element: HTMLElement) => void) => {
      Object.defineProperties(element, {
        clientWidth: { value: window.innerWidth },
        clientHeight: { value: 700 }
      })
      resize(element)
      return {}
    },
    defineSeparators: jest.fn(),
    ThrottledCaller: jest.fn(),
    fetchMetadataLocalStorage: (key: string) => JSON.parse(localStorage.getItem(key) ?? '{}'),
    setMetadataLocalStorage: (key: string, value: unknown) => {
      localStorage.setItem(key, JSON.stringify(value))
    },
    languageStore: writable('en'),
    get Component () {
      return jest.requireActual('./mocks/DraftNavigationComponent.svelte').default
    },
    Scroller: jest.requireActual('./mocks/Slot.svelte').default,
    Breadcrumbs: empty,
    Header: empty,
    Label: empty,
    Loading: empty,
    Separator: empty
  }
})
jest.mock('@hcengineering/ui/src/popups', () => ({ closePopup: jest.fn() }))
jest.mock('@hcengineering/workbench-resources', () => ({
  ...jest.requireActual('@hcengineering/workbench-resources/src/sidebar'),
  isElementFromSidebar: () => true
}))
jest.mock('@hcengineering/workbench-resources/src/utils', () => ({
  locationWorkspaceStore: jest.requireMock('svelte/store').writable('ws')
}))
jest.mock('@hcengineering/workbench-resources/src/components/sidebar/SidebarTabs.svelte', () =>
  jest.requireActual('./mocks/Empty.svelte')
)
jest.mock('@hcengineering/workbench-resources/src/components/sidebar/widgets/WidgetsBar.svelte', () =>
  jest.requireActual('./mocks/Empty.svelte')
)
jest.mock('@hcengineering/activity-resources', () => ({
  getSpace: (object: Doc) => object.space,
  editingMessageStore: jest.requireMock('svelte/store').writable(undefined),
  messageInFocus: jest.requireMock('svelte/store').writable(undefined),
  getMessageFromLoc: () => undefined
}))
jest.mock('@hcengineering/notification-resources', () => ({
  InboxNotificationsClientImpl: {
    getClient: () => ({ contextByDoc: jest.requireMock('svelte/store').writable(new Map()) })
  }
}))
jest.mock('@hcengineering/view-resources', () => ({
  classIcon: jest.fn(),
  getObjectId: jest.fn(),
  getObjectLinkId: async (_providers: unknown, id: string) => id,
  parseLinkId: async (_providers: unknown, id: string) => id
}))
jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  translate: async () => 'Thread',
  getResource: async () => jest.requireActual('../../../../navigation').closeChatWidgetTab
}))
jest.mock('@hcengineering/text', () => ({ EmptyMarkup: '{}', isEmptyMarkup: (value: string) => value === '{}' }))
jest.mock('@hcengineering/presence-resources', () => ({
  setTyping: jest.fn(),
  clearTyping: jest.fn(),
  Presence: jest.requireActual('./mocks/Empty.svelte').default
}))
jest.mock('@hcengineering/attachment-resources', () => ({
  loadSavedAttachments: jest.fn(),
  AttachmentRefInput: jest.requireActual('../../../chat-message/__tests__/mocks/AttachmentRefInputMock.svelte').default
}))
jest.mock('@hcengineering/presentation', () => ({
  ...jest.requireActual('@hcengineering/presentation/src/drafts'),
  getClient: () => ({
    findAll: async (cls: string) => (cls === activity.class.ActivityMessage ? threads : channels),
    findOne: async (_cls: string, { _id }: { _id: string }) => documents.get(_id),
    getModel: () => ({ findAllSync: (cls: string) => (cls === workbench.class.Widget ? [widget] : []) }),
    getHierarchy: () => ({
      isDerived: (cls: string, base: string) =>
        cls === base ||
        (base === chunter.class.ChunterSpace && (cls === chunter.class.Channel || cls === chunter.class.DirectMessage)),
      getClass: () => ({ label: 'Channel' }),
      classHierarchyMixin: () => undefined
    })
  }),
  createQuery: () => ({
    query: (_cls: string, { _id }: { _id: string }, onResult: (result: Doc[]) => void) => {
      const doc = documents.get(_id)
      onResult(doc === undefined ? [] : [doc])
    },
    unsubscribe: () => {}
  })
}))
jest.mock('../../../../utils', () => ({
  getChannelSpace: (_cls: string, _id: string, space: string) => space,
  getChannelName: async (id: string) => id,
  getObjectIcon: jest.fn()
}))
jest.mock('../../../../quote-action', () => ({ registerQuoteInput: jest.fn() }))
jest.mock('../../../Header.svelte', () => jest.requireActual('./mocks/Empty.svelte'))
jest.mock('../../../ChannelTypingInfo.svelte', () => jest.requireActual('./mocks/Empty.svelte'))
jest.mock('../../../../index', () => ({
  ThreadView: jest.requireActual('../../../threads/ThreadView.svelte').default
}))
jest.mock('../../../Channel.svelte', () => jest.requireActual('./mocks/Empty.svelte'))
jest.mock('../../../ChannelHeader.svelte', () => jest.requireActual('./mocks/Empty.svelte'))
jest.mock('../../../ChannelView.svelte', () => jest.requireActual('./mocks/Empty.svelte'))
jest.mock('../../navigator/ChatNavigator.svelte', () => jest.requireActual('./mocks/Empty.svelte'))
jest.mock('../../../threads/ThreadContent.svelte', () =>
  jest.requireActual('./mocks/DraftNavigationThreadContent.svelte')
)

const channels = [
  { _id: 'general', _class: chunter.class.Channel },
  { _id: 'other', _class: chunter.class.Channel },
  { _id: 'direct', _class: chunter.class.DirectMessage }
] as const
const threads = channels.map((channel) => ({
  _id: `${channel._id}-thread`,
  _class: activity.class.ActivityMessage,
  attachedTo: channel._id,
  attachedToClass: channel._class
}))
const documents = new Map(
  [...channels, ...threads].map((doc) => [doc._id, { ...doc, space: 'space' } as unknown as Doc])
)
const widget = {
  _id: config.ids.ChatWidget,
  component: 'test-thread-widget',
  onTabClose: 'test-close-tab'
} as unknown as Widget

async function settle (): Promise<void> {
  for (let i = 0; i < 15; i++) await tick()
}

function selectedThread (): string | undefined {
  const state = get(sidebarStore).widgetsState.get(widget._id)
  return (state?.tabs.find((tab) => tab.id === state.tab) as ChatWidgetTab | undefined)?.data.thread
}

it.each([
  { name: 'channel draft', width: 1440, index: 0, thread: false, times: 1 },
  { name: 'thread in the same channel', width: 1440, index: 0, thread: true, times: 1 },
  { name: 'thread in a different channel', width: 1440, index: 1, thread: true, times: 1 },
  { name: 'thread in a direct message', width: 1440, index: 2, thread: true, times: 1 },
  { name: 'the same thread twice at phone width', width: 390, index: 0, thread: true, times: 2 },
  {
    name: 'thread while another sidebar widget is open',
    width: 1440,
    index: 1,
    thread: true,
    times: 1,
    otherWidget: true
  }
])('resumes $name from Drafts', async ({ width, index, thread, times, otherWidget }) => {
  jest.useFakeTimers()
  const originalWidth = window.innerWidth
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
  deviceOptionsStore.update((options) => ({
    ...options,
    isMobile: width < 600,
    isPortrait: width < 600,
    minWidth: width < 600
  }))
  const channel = channels[index]
  const id = thread ? threads[index]._id : channel._id
  const draftId = `draft-${id}`
  const message = 'Unsent draft text'
  setDraftScope('account', 'ws')
  const scope = get(draftScopeStore)
  if (scope === undefined) throw new Error('Missing draft scope')
  const messageClass = thread ? chunter.class.ThreadMessage : chunter.class.ChatMessage
  new ScopedDraftController(scope, `${id}_${messageClass}`).save({ _id: draftId, message, attachments: 0 })

  sidebarStore.set({
    variant: SidebarVariant.EXPANDED,
    float: true,
    widget: otherWidget === true ? ('other-widget' as Widget['_id']) : undefined,
    widgetsState: new Map()
  })
  navigate({ path: ['workbench', 'ws', chunterId, encodeObjectURI(channels[0]._id, channels[0]._class)] })
  const target = document.createElement('div')
  const chat = new Chat({ target })
  const sidebar = new SidebarExpanded({ target, props: { widgets: [widget] } })
  try {
    for (let i = 0; i < times; i++) {
      navigate({ path: ['workbench', 'ws', chunterId, 'drafts'] })
      await settle()
      const row = target.querySelector<HTMLButtonElement>(`[data-draft-target="${id}"]`)
      expect(row).not.toBeNull()
      row?.click()
      await settle()
      jest.advanceTimersByTime(100)
      await settle()
      expect(getCurrentLocation().path[3]).toBe(encodeObjectURI(channel._id, channel._class))
      expect(selectedThread()).toBe(thread ? id : undefined)
      if (thread) {
        expect(getCurrentLocation().path[4]).toBe(id)
        expect(target.querySelector<HTMLInputElement>(`[data-draft-editor="${draftId}"]`)?.value).toBe(message)
      }
    }
  } finally {
    sidebar.$destroy()
    chat.$destroy()
    setDraftScope()
    localStorage.clear()
    jest.useRealTimers()
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth })
  }
})
