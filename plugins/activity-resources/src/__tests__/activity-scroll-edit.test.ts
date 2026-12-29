/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { ActivityMessage, WithReferences } from '@hcengineering/activity'
import type { Doc, Ref } from '@hcengineering/core'
import { tick } from 'svelte'
import type * as SvelteStore from 'svelte/store'
import Activity from '../components/Activity.svelte'
import { editingMessageStore, messageInFocus } from '../activity'

jest.mock(
  '@hcengineering/activity',
  () => ({
    __esModule: true,
    default: {
      class: { ActivityExtension: 'extension', ActivityMessage: 'message', ActivityReference: 'reference' },
      icon: { Activity: 'activity' },
      string: { Activity: 'Activity' }
    }
  }),
  { virtual: true }
)
jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: jest.fn() } }), { virtual: true })
jest.mock(
  '@hcengineering/core',
  () => ({
    SortingOrder: { Ascending: 1, Descending: -1 },
    getCurrentAccount: () => ({ socialIds: [] })
  }),
  { virtual: true }
)
jest.mock(
  '@hcengineering/presentation',
  () => ({
    createQuery: () => ({
      query: (_collection: unknown, _query: unknown, onMessages: (messages: unknown[]) => void) => {
        onMessages([{ _id: '0', collection: 'comments' }])
        return true
      },
      unsubscribe: jest.fn()
    }),
    getClient: () => ({
      getHierarchy: () => ({ getClass: () => ({ extends: undefined }) }),
      getModel: () => ({ findAllSync: () => [] })
    })
  }),
  { virtual: true }
)
jest.mock(
  '@hcengineering/ui',
  () => ({
    Grid: jest.requireActual('./fixtures/SlotsStub.svelte').default,
    Lazy: jest.requireActual('./fixtures/SlotsStub.svelte').default,
    Section: jest.requireActual('./fixtures/SlotsStub.svelte').default,
    Spinner: jest.requireActual('./fixtures/BasePreviewStub.svelte').default,
    location: {
      subscribe: (subscriber: (value: { message: string }) => void) => {
        subscriber({ message: '0' })
        return () => undefined
      }
    }
  }),
  { virtual: true }
)
jest.mock('../activity', () => {
  const { writable } = jest.requireActual<typeof SvelteStore>('svelte/store')
  return { editingMessageStore: writable(undefined), messageInFocus: writable(undefined) }
})
jest.mock('../activityMessagesUtils', () => ({
  combineActivityMessages: (messages: ActivityMessage[]) => messages,
  sortActivityMessages: (messages: ActivityMessage[]) => messages
}))
jest.mock('../utils', () => ({
  canGroupMessages: () => false,
  getActivityNewestFirst: () => false,
  getMessageFromLoc: () => '0',
  getSpace: () => 'space'
}))
jest.mock('../components/ActivityExtension.svelte', () => jest.requireActual('./fixtures/BasePreviewStub.svelte'))
jest.mock('../components/ActivityFilter.svelte', () => jest.requireActual('./fixtures/ActivityFilterStub.svelte'))
jest.mock('../components/activity-message/ActivityMessagePresenter.svelte', () =>
  jest.requireActual('./fixtures/ActivityMessageStub.svelte')
)

const object = { _id: 'doc', _class: 'class', space: 'space', references: 0 } as unknown as WithReferences<Doc>
const originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
const scrollIntoView = jest.fn()
let component: Activity | undefined

beforeEach(() => {
  jest.useFakeTimers()
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView })
})

afterEach(() => {
  component?.$destroy()
  component = undefined
  editingMessageStore.set(undefined)
  document.body.replaceChildren()
  scrollIntoView.mockClear()
  jest.clearAllTimers()
  jest.useRealTimers()
  jest.restoreAllMocks()
})

afterAll(() => {
  if (originalScrollIntoView === undefined) {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
  } else {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView)
  }
})

it('cancels a pending deep-link scroll when comment editing starts', async () => {
  const boundary = document.createElement('div')
  component = new Activity({ target: document.body, props: { object, boundary, showCommenInput: false } })
  await tick()
  messageInFocus.set('0' as Ref<ActivityMessage>)
  await tick()

  expect(scrollIntoView).toHaveBeenCalled()
  scrollIntoView.mockClear()

  const container = document.createElement('div')
  jest.spyOn(container, 'clientHeight', 'get').mockReturnValue(100)
  jest.spyOn(container, 'clientWidth', 'get').mockReturnValue(200)
  component.onContainerResized(container)
  editingMessageStore.set('0' as Ref<ActivityMessage>)
  await tick()
  jest.advanceTimersByTime(300)

  expect(scrollIntoView).not.toHaveBeenCalled()
})

it('keeps delayed deep-link scrolling when another object was already being edited', async () => {
  editingMessageStore.set('foreign' as Ref<ActivityMessage>)
  messageInFocus.set('0' as Ref<ActivityMessage>)

  expect(scrollIntoView).not.toHaveBeenCalled()

  const boundary = document.createElement('div')
  component = new Activity({ target: document.body, props: { object, boundary, showCommenInput: false } })
  await tick()
  messageInFocus.set('0' as Ref<ActivityMessage>)
  await tick()

  expect(scrollIntoView).toHaveBeenCalledTimes(1)
  scrollIntoView.mockClear()

  const container = document.createElement('div')
  jest.spyOn(container, 'clientHeight', 'get').mockReturnValue(100)
  jest.spyOn(container, 'clientWidth', 'get').mockReturnValue(200)
  component.onContainerResized(container)
  await tick()
  jest.advanceTimersByTime(300)

  expect(scrollIntoView).toHaveBeenCalledTimes(1)
})
