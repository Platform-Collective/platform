// SPDX-License-Identifier: EPL-2.0

import type * as ActivityApi from '@hcengineering/activity'
import {
  type AccountUuid,
  AccountRole,
  type Class,
  type Doc,
  type PersonId,
  type Ref,
  setCurrentAccount,
  type Space
} from '@hcengineering/core'
import { addLocation } from '@hcengineering/platform'
import type { Location } from '@hcengineering/ui'
import { tick, type SvelteComponent } from 'svelte'
import { get, readable, type Writable, writable } from 'svelte/store'

import type * as ActivityStore from '../activity'
import type * as ActivityModule from '../components/Activity.svelte'
import type * as ActivityUtils from '../utils'

type ActivityMessage = ActivityApi.ActivityMessage

const { default: activity, activityId } = jest.requireActual<typeof ActivityApi>('@hcengineering/activity')

const TARGET = 'comment-15' as Ref<ActivityMessage>
const OTHER_TARGET = 'comment-3' as Ref<ActivityMessage>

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
    get Panel () {
      return jest.requireActual('../../../../packages/ui/src/components/Panel.svelte').default
    },
    Component: jest.requireActual('./mocks/PanelComponentMock.svelte').default,
    deviceOptionsStore: mockDevice,
    printModeStore: readable(false),
    resizeObserver: () => {},
    getCurrentResolvedLocation: () => get(mockLocation),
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

const mockDevice = readable({ isMobile: true })

jest.mock('@hcengineering/activity', () => {
  const api = jest.requireActual('@hcengineering/activity')
  return {
    ...api,
    default: {
      ...api.default,
      component: {
        ...api.default.component,
        get Activity () {
          return jest.requireActual('../components/Activity.svelte').default
        }
      }
    }
  }
})

jest.mock(
  '@hcengineering/presence',
  () => ({
    __esModule: true,
    default: { component: { Presence: 'presence:component:Presence' } }
  }),
  { virtual: true }
)

jest.mock('../../../../packages/ui/src', () => ({
  Button: jest.requireActual('./mocks/EmptyMock.svelte').default,
  ButtonGroup: jest.requireActual('./mocks/EmptyMock.svelte').default,
  Header: jest.requireActual('./mocks/EmptyMock.svelte').default,
  Separator: jest.requireActual('./mocks/EmptyMock.svelte').default,
  Scroller: jest.requireActual('../../../../packages/ui/src/components/Scroller.svelte').default,
  defineSeparators: () => {},
  deviceOptionsStore: mockDevice,
  resizeObserver: () => {}
}))

jest.mock('../../../../packages/ui/src/plugin', () => ({
  __esModule: true,
  default: { string: { Close: 'Close' } }
}))

jest.mock('@hcengineering/theme', () => ({ themeStore: readable({ fontSize: 14 }) }), { virtual: true })

jest.mock('../../../../packages/ui/src/resize', () => ({ resizeObserver: () => {} }))
jest.mock('../../../../packages/ui/src/tooltips', () => ({
  closeTooltip: () => {},
  tooltipstore: readable({})
}))
jest.mock('../../../../packages/ui/src/types', () => ({ defaultSP: { multipler: { top: 0, bottom: 0 } } }))
jest.mock('../../../../packages/ui/src/utils', () => ({
  DelayedCaller: class {
    call (callback: () => void): void {
      callback()
    }
  }
}))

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
let mockScrollOptions: ScrollIntoViewOptions[] = []
let clearMessageInLocation: () => void
let messageInFocus: Writable<Ref<ActivityMessage> | undefined>
let feed: SvelteComponent | undefined
let panel: SvelteComponent | undefined
let boundary: HTMLElement | undefined

beforeAll(() => {
  setCurrentAccount({
    uuid: 'account' as AccountUuid,
    role: AccountRole.User,
    primarySocialId: OBJECT.modifiedBy,
    socialIds: [OBJECT.modifiedBy],
    fullSocialIds: []
  })

  // jsdom has no layout. Recording the elements is all the feed needs.
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    configurable: true,
    value: function (this: HTMLElement, options: ScrollIntoViewOptions): void {
      mockScrolledIntoView.push(this)
      mockScrollOptions.push(options)
    }
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: mockScrollTo })
  Activity = jest.requireActual<typeof ActivityModule>('../components/Activity.svelte').default
  const { shouldScrollToActivity } = jest.requireActual<typeof ActivityUtils>('../utils')
  addLocation(activityId, async () => ({
    default: async () => ({ function: { ShouldScrollToActivity: shouldScrollToActivity } })
  }))
  ;({ clearMessageInLocation, messageInFocus } = jest.requireActual<typeof ActivityStore>('../activity'))
})

beforeEach(() => {
  window.history.replaceState(null, '', '/workbench/workspace/tracker/WS-7')
  mockLocation.set(route())
  mockQueries.length = 0
  mockScrollTo.mockClear()
  mockScrolledIntoView = []
  mockScrollOptions = []
})

afterEach(() => {
  panel?.$destroy()
  panel = undefined
  jest.useRealTimers()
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

function publishComments (count = 20): void {
  const requests = mockQueries.flatMap((query) => query.requests)
  const request = requests.reverse().find(({ _class }) => _class === activity.class.ActivityMessage)
  if (request === undefined) throw new Error('The feed did not ask for messages')
  request.callback(comments(count))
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

  it('scrolls only once for a repeated selection when the feed updates and grows', async () => {
    jest.useFakeTimers()
    const element = openFeed()
    let height = 400
    Object.defineProperty(element, 'clientHeight', { configurable: true, get: () => height })
    const grow = (): void => {
      height += 200
      feed?.onContainerResized(element)
    }
    publishComments()
    messageInFocus.set(TARGET)
    mockLocation.set(route({ message: TARGET }))
    await settle()
    const target = document.getElementById(TARGET)
    expect(mockScrolledIntoView).toEqual([target])

    // The feed grows shortly before the reader scrolls away and selects the message again.
    grow()
    element.dispatchEvent(new Event('wheel'))
    messageInFocus.set(TARGET)
    mockLocation.set(route({ message: TARGET }))
    await settle()
    jest.advanceTimersByTime(300)
    expect(mockScrolledIntoView).toEqual([target, target])

    publishComments(25)
    await settle()
    element.dispatchEvent(new Event('wheel'))
    grow()
    publishComments(30)
    await settle()
    jest.advanceTimersByTime(300)

    expect(mockScrolledIntoView).toEqual([target, target])
    expect(isHighlighted(TARGET)).toBe(true)
  })
})

function openMobilePanel (): HTMLElement {
  const { default: Panel } = jest.requireActual<{ default: typeof SvelteComponent }>(
    '../../../../packages/panel/src/components/Panel.svelte'
  )
  boundary = document.body.appendChild(document.createElement('div'))
  panel = new Panel({ target: boundary, props: { object: OBJECT, withoutInput: true, selectedAside: false } })
  const scroller = boundary.querySelector<HTMLElement>('.popupPanel-body__mobile .scroller-container .scroll')
  if (scroller === null) throw new Error('The mobile panel has no outer scroller')
  return scroller
}

function openIssue (issue: string, message?: Ref<ActivityMessage>): void {
  const path = ['workbench', 'workspace', 'tracker', issue]
  window.history.replaceState(null, '', '/' + path.join('/') + (message === undefined ? '' : `?message=${message}`))
  mockLocation.set({ path, query: message === undefined ? undefined : { message } })
}

async function openInboxTarget (): Promise<{ scroller: HTMLElement, target: Element | null }> {
  openIssue('WS-7')
  const scroller = openMobilePanel()
  await settle()
  publishComments()
  messageInFocus.set(TARGET)
  openIssue('WS-7', TARGET)
  await settle()

  const target = scroller.querySelector(`#${TARGET}`)
  expect(target).toBe(document.activeElement)
  expect(mockScrolledIntoView).toEqual([target])
  return { scroller, target }
}

describe('the activity feed in the mobile panel', () => {
  it('focuses the unread Inbox target once when its page arrives after the first page', async () => {
    jest.useFakeTimers()
    openIssue('WS-7')
    const scroller = openMobilePanel()
    await settle()
    publishComments(2)
    await settle()

    messageInFocus.set(TARGET)
    openIssue('WS-7', TARGET)
    await settle()
    expect(mockScrolledIntoView).toHaveLength(0)

    publishComments()
    await settle()
    jest.advanceTimersByTime(150)
    await settle()

    const target = scroller.querySelector(`#${TARGET}`)
    expect(target).toBe(document.activeElement)
    expect(isHighlighted(TARGET)).toBe(true)
    expect(mockScrolledIntoView).toEqual([target])

    scroller.scrollTop = 240
    scroller.dispatchEvent(new Event('wheel'))
    openIssue('issue', TARGET)
    mockLocation.set({ ...get(mockLocation), query: { message: TARGET, context: 'inbox-context' } })
    publishComments()
    await settle()
    jest.advanceTimersByTime(300)

    expect(mockScrolledIntoView).toEqual([target])
    expect(scroller.scrollTop).toBe(240)
  })

  it('returns to the message when the reader selects the same Inbox item again', async () => {
    jest.useFakeTimers()
    const { scroller, target } = await openInboxTarget()
    scroller.scrollTop = 240
    scroller.dispatchEvent(new Event('wheel'))

    messageInFocus.set(TARGET)
    openIssue('WS-7', TARGET)
    await settle()
    jest.advanceTimersByTime(300)

    expect(mockScrolledIntoView).toEqual([target, target])
    expect(target).toBe(document.activeElement)
    expect(isHighlighted(TARGET)).toBe(true)
    expect(get(messageInFocus)).toBeUndefined()
  })

  it('reveals the Inbox target at the nearest edge of the viewport', async () => {
    jest.useFakeTimers()
    const { target } = await openInboxTarget()

    expect(mockScrolledIntoView).toEqual([target])
    expect(mockScrollOptions).toEqual([{ block: 'nearest', behavior: 'instant' }])
  })

  it('keeps the reading position when only the route or its alias repeats the message', async () => {
    jest.useFakeTimers()
    const { scroller, target } = await openInboxTarget()
    scroller.scrollTop = 240
    scroller.dispatchEvent(new Event('wheel'))

    openIssue('WS-7', TARGET)
    await settle()
    openIssue('issue', TARGET)
    await settle()
    jest.advanceTimersByTime(300)

    expect(mockScrolledIntoView).toEqual([target])
    expect(scroller.scrollTop).toBe(240)
    expect(isHighlighted(TARGET)).toBe(true)
  })

  it('scrolls once when the same Inbox item is selected again before its row arrives', async () => {
    jest.useFakeTimers()
    openIssue('WS-7')
    const scroller = openMobilePanel()
    await settle()
    publishComments(2)
    await settle()

    messageInFocus.set(TARGET)
    openIssue('WS-7', TARGET)
    await settle()
    messageInFocus.set(TARGET)
    openIssue('WS-7', TARGET)
    await settle()
    expect(mockScrolledIntoView).toHaveLength(0)

    publishComments()
    await settle()
    jest.advanceTimersByTime(300)
    await settle()

    const target = scroller.querySelector(`#${TARGET}`)
    expect(mockScrolledIntoView).toEqual([target])
    expect(target).toBe(document.activeElement)
  })

  it('focuses the latest Inbox item and restores the previous target on back navigation', async () => {
    jest.useFakeTimers()
    openIssue('WS-7', TARGET)
    const scroller = openMobilePanel()
    await settle()
    publishComments(2)
    await settle()

    openIssue('WS-7', OTHER_TARGET)
    await settle()
    publishComments()
    await settle()
    jest.advanceTimersByTime(150)
    await settle()

    const second = scroller.querySelector(`#${OTHER_TARGET}`)
    expect(second).toBe(document.activeElement)
    expect(mockScrolledIntoView).toEqual([second])
    expect(isHighlighted(TARGET)).toBe(false)

    clearMessageInLocation()
    await settle()
    expect(second).toBe(document.activeElement)

    openIssue('WS-7', TARGET)
    await settle()
    const first = scroller.querySelector(`#${TARGET}`)
    expect(first).toBe(document.activeElement)
    expect(mockScrolledIntoView).toEqual([second, first])
  })

  it('scrolls to linked messages on first open and after switching issues', async () => {
    jest.useFakeTimers()
    openIssue('WS-7', TARGET)
    const scroller = openMobilePanel()
    await settle()
    publishComments()
    await settle()
    jest.advanceTimersByTime(150)

    expect(mockScrolledIntoView).toContain(scroller.querySelector(`#${TARGET}`))

    mockScrolledIntoView = []
    openIssue('WS-8', OTHER_TARGET)
    panel?.$set({ object: { ...OBJECT, _id: 'other-issue' as Ref<Doc> } })
    await settle()
    publishComments()
    await settle()
    jest.advanceTimersByTime(150)

    expect(mockScrolledIntoView).toContain(scroller.querySelector(`#${OTHER_TARGET}`))
  })

  it('preserves the first swipe and resets immediately on an unlinked issue change', async () => {
    jest.useFakeTimers()
    const scroller = openMobilePanel()
    await settle()

    jest.advanceTimersByTime(300)
    scroller.scrollTop = 480
    scroller.dispatchEvent(new Event('scroll'))
    jest.advanceTimersByTime(900)
    expect(scroller.scrollTop).toBe(480)

    openIssue('WS-8')
    panel?.$set({ object: { ...OBJECT, _id: 'other-issue' as Ref<Doc> } })
    await settle()
    expect(scroller.scrollTop).toBe(0)

    scroller.scrollTop = 300
    panel?.$set({ panelWidth: 390 })
    await settle()
    jest.advanceTimersByTime(1200)
    expect(scroller.scrollTop).toBe(300)
  })
})
