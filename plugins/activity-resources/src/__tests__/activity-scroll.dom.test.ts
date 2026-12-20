// SPDX-License-Identifier: EPL-2.0

import activity, { type ActivityMessage } from '@hcengineering/activity'
import { type Class, type Doc, type PersonId, type Ref, type Space } from '@hcengineering/core'
import type { Location } from '@hcengineering/ui'
import { tick, type SvelteComponent } from 'svelte'
import { get, type Writable, writable } from 'svelte/store'

import type * as ActivityStore from '../activity'
import type * as ActivityModule from '../components/Activity.svelte'

const TARGET = 'comment-15' as Ref<ActivityMessage>

function route (query?: Record<string, string | null>): Location {
  return { path: ['workbench', 'workspace', 'tracker', 'WS-7'], query }
}

const OBJECT = {
  _id: 'issue' as Ref<Doc>,
  _class: 'tracker:class:Issue' as Ref<Class<Doc>>,
  space: 'workspace' as Ref<Space>,
  modifiedOn: 0,
  modifiedBy: 'person' as PersonId,
  references: 0
}

const mockLocation = writable<Location>(route())
const mockQueries: MockQuery[] = []
const mockClient = {
  getHierarchy: () => ({ getClass: () => ({ extends: undefined }) }),
  getModel: () => ({ findAllSync: () => [] })
}

const mockScrollTo = jest.fn(function (this: HTMLElement, options?: ScrollToOptions): void {
  this.scrollTop = options?.top ?? this.scrollTop
})

jest.mock(
  '@hcengineering/presentation',
  () => ({
    createQuery: () => {
      const query = new MockQuery()
      mockQueries.push(query)
      return query
    },
    getClient: () => mockClient,
    isSpace: () => false,
    onClient: () => {}
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/ui',
  () => ({
    get location () {
      return mockLocation
    },
    getCurrentLocation: () => {
      const current = get(mockLocation)
      return { path: [...current.path], query: { ...current.query }, fragment: current.fragment }
    },
    navigate: (location: Location) => {
      mockLocation.set(location)
      return true
    },
    closePopup: () => {},
    getEventPositionElement: () => undefined,
    showPopup: () => {},
    Grid: jest.requireActual('./mocks/GridMock.svelte').default,
    Lazy: jest.requireActual('./mocks/SlotMock.svelte').default,
    Section: jest.requireActual('./mocks/SectionMock.svelte').default,
    Spinner: jest.requireActual('./mocks/SpinnerMock.svelte').default
  }),
  { virtual: true }
)

jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: jest.fn() } }), { virtual: true })

// The order of the feed is not part of these checks.
jest.mock('../activityMessagesUtils', () => ({
  combineActivityMessages: (messages: ActivityMessage[]) => messages,
  sortActivityMessages: (messages: ActivityMessage[]) => messages
}))

jest.mock('../components/ActivityExtension.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))
jest.mock('../components/ActivityFilter.svelte', () => ({
  default: jest.requireActual('./mocks/ActivityFilterMock.svelte').default
}))
jest.mock('../components/activity-message/ActivityMessagePresenter.svelte', () => ({
  default: jest.requireActual('./mocks/ActivityMessageMock.svelte').default
}))
jest.mock('../components/activity-message/ActivityMessageTooltip.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))

interface MockRequest {
  _class: Ref<Class<Doc>>
  callback: (rows: unknown[]) => void
}

class MockQuery {
  readonly requests: MockRequest[] = []

  query (_class: Ref<Class<Doc>>, _query: unknown, callback: (rows: unknown[]) => void): undefined {
    this.requests.push({ _class, callback })
    return undefined
  }

  unsubscribe (): void {}
}

let Activity: (typeof ActivityModule)['default']
let mockScrolledIntoView: HTMLElement[] = []
let clearMessageInLocation: () => void
let messageInFocus: Writable<Ref<ActivityMessage> | undefined>
let feed: SvelteComponent | undefined
let boundary: HTMLElement | undefined

beforeAll(() => {
  // jsdom has no layout. Recording the elements is all the feed needs.
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    configurable: true,
    value: function (this: HTMLElement): void {
      mockScrolledIntoView.push(this)
    }
  })
  Activity = jest.requireActual<typeof ActivityModule>('../components/Activity.svelte').default
  ;({ clearMessageInLocation, messageInFocus } = jest.requireActual<typeof ActivityStore>('../activity'))
})

beforeEach(() => {
  mockLocation.set(route())
  mockQueries.length = 0
  mockScrollTo.mockClear()
  mockScrolledIntoView = []
})

afterEach(() => {
  feed?.$destroy()
  feed = undefined
  boundary?.remove()
  boundary = undefined
})

function comments (count: number): ActivityMessage[] {
  return Array.from(
    { length: count },
    (_, index) =>
      ({
        _id: `comment-${index}`,
        _class: activity.class.ActivityMessage,
        space: OBJECT.space,
        attachedTo: OBJECT._id,
        collection: 'comments',
        createdOn: index * 60_000,
        createdBy: 'person'
      }) as unknown as ActivityMessage
  )
}

async function settle (): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await tick()
    await Promise.resolve()
  }
}

function openFeed (): HTMLElement {
  const element = document.createElement('div')
  Object.defineProperty(element, 'scrollTo', { configurable: true, value: mockScrollTo })
  document.body.append(element)
  boundary = element
  const target = document.createElement('div')
  element.append(target)
  feed = new Activity({
    target,
    props: { object: OBJECT, boundary: element, showCommenInput: false, focusIndex: 1000 }
  })
  return element
}

function publishComments (): void {
  const requests = mockQueries.flatMap((query) => query.requests)
  const request = requests.reverse().find(({ _class }) => _class === activity.class.ActivityMessage)
  if (request === undefined) throw new Error('The feed did not ask for messages')
  request.callback(comments(20))
}

function isHighlighted (id: string): boolean | undefined {
  return document.getElementById(id)?.classList.contains('highlighted')
}

describe('the scroll position of the activity feed', () => {
  it('starts at the top when a document opens without a message target', () => {
    const element = openFeed()

    expect(mockScrollTo).toHaveBeenCalledTimes(1)
    expect(mockScrollTo).toHaveBeenCalledWith({ top: 0 })
    expect(element.scrollTop).toBe(0)
  })

  it('returns to the top when the reader navigates to another document without a target', async () => {
    const element = openFeed()
    publishComments()
    await settle()
    mockScrollTo.mockClear()
    element.scrollTop = 480

    mockLocation.set({ path: ['workbench', 'workspace', 'tracker', 'WS-8'] })
    await settle()

    expect(mockScrollTo).toHaveBeenCalledTimes(1)
    expect(mockScrollTo).toHaveBeenCalledWith({ top: 0 })
    expect(element.scrollTop).toBe(0)
  })

  it('returns to the top when the reader leaves a highlighted message for another document', async () => {
    const element = openFeed()
    publishComments()
    await settle()
    mockLocation.set(route({ message: TARGET }))
    await settle()
    expect(isHighlighted(TARGET)).toBe(true)
    mockScrollTo.mockClear()
    element.scrollTop = 480

    mockLocation.set({ path: ['workbench', 'workspace', 'tracker', 'WS-8'] })
    await settle()

    expect(mockScrollTo).toHaveBeenCalledTimes(1)
    expect(mockScrollTo).toHaveBeenCalledWith({ top: 0 })
    expect(element.scrollTop).toBe(0)
    expect(isHighlighted(TARGET)).toBe(false)
  })

  it('returns to the top when another notification context is selected without a target', async () => {
    const element = openFeed()
    publishComments()
    await settle()
    mockLocation.set(route({ context: 'context-1', message: TARGET }))
    await settle()
    mockScrollTo.mockClear()
    element.scrollTop = 480

    mockLocation.set(route({ context: 'context-2' }))
    await settle()

    expect(mockScrollTo).toHaveBeenCalledTimes(1)
    expect(mockScrollTo).toHaveBeenCalledWith({ top: 0 })
    expect(element.scrollTop).toBe(0)
    expect(isHighlighted(TARGET)).toBe(false)
  })

  it('keeps the reading position when the highlight of a linked message clears its URL', async () => {
    // The link is in the address when the document opens.
    mockLocation.set(route({ message: TARGET }))
    const element = openFeed()
    publishComments()
    // The feed repeats the scroll to the target once its row exists.
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 150)
    })
    expect(isHighlighted(TARGET)).toBe(true)
    mockScrollTo.mockClear()
    element.scrollTop = 480

    clearMessageInLocation()
    await settle()

    expect(mockScrollTo).not.toHaveBeenCalled()
    expect(element.scrollTop).toBe(480)
    expect(isHighlighted(TARGET)).toBe(false)
  })

  it('keeps the reading position when the highlight of a focused message clears its URL', async () => {
    const element = openFeed()
    publishComments()
    await settle()
    // A notification names the message before its location arrives.
    messageInFocus.set(TARGET)
    mockLocation.set(route({ context: 'context-1', message: TARGET }))
    await settle()
    expect(isHighlighted(TARGET)).toBe(true)
    mockScrollTo.mockClear()
    element.scrollTop = 480

    clearMessageInLocation()
    await settle()

    expect(mockScrollTo).not.toHaveBeenCalled()
    expect(element.scrollTop).toBe(480)
    expect(isHighlighted(TARGET)).toBe(false)
  })

  it('follows a new message target after the previous highlight was cleared', async () => {
    openFeed()
    publishComments()
    await settle()
    mockLocation.set(route({ message: TARGET }))
    await settle()
    clearMessageInLocation()
    await settle()
    mockScrolledIntoView = []

    mockLocation.set(route({ message: 'comment-3' }))
    await settle()

    expect(mockScrolledIntoView.map((element) => element.id)).toContain('comment-3')
    expect(isHighlighted('comment-3')).toBe(true)
    expect(isHighlighted(TARGET)).toBe(false)
  })
})
