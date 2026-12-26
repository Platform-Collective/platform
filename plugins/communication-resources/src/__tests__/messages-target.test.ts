/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Card } from '@hcengineering/card'
import {
  ActivityUpdateType,
  MessageType,
  NotificationType,
  SortingOrder,
  type Message
} from '@hcengineering/communication-types'
import { setCurrentAccount, type Account } from '@hcengineering/core'
import { tick } from 'svelte'

import MessagesList from '../components/MessagesList.svelte'
import type { MessageTarget } from '../types'

interface QueryParams {
  order: SortingOrder
  limit: number
  from?: Date
}

const mockQuery = jest.fn()
const mockUnsubscribe = jest.fn()
const mockNotificationsQuery = jest.fn()
const mockUpdateNotifications = jest.fn()

jest.mock('@hcengineering/presentation', () => ({
  createMessagesQuery: () => ({ query: mockQuery, unsubscribe: mockUnsubscribe }),
  createNotificationsQuery: () => ({ query: mockNotificationsQuery, unsubscribe: jest.fn() }),
  getCommunicationClient: () => ({ updateNotifications: mockUpdateNotifications, updateNotificationContext: jest.fn() })
}))
jest.mock('@hcengineering/ui', () => ({
  deviceOptionsStore: jest.requireActual('svelte/store').writable({ isMobile: false }),
  isAppFocusedStore: jest.requireActual('svelte/store').writable(true)
}))
jest.mock('@hcengineering/contact-resources', () => ({
  translationStore: jest.requireActual('svelte/store').writable(undefined)
}))
jest.mock('@hcengineering/view-resources', () => ({}))
jest.mock('../stores', () => ({ messageEditingStore: jest.requireActual('svelte/store').writable(undefined) }))
jest.mock('../components/message/MessagesGroupPresenter.svelte', () => jest.requireActual('./MessagesTestGroup.svelte'))
jest.mock('../components/message/MessagesLoading.svelte', () => jest.requireActual('./MessageTestEmpty.svelte'))

const minute = 60 * 1000
const messageHeight = 20
const viewHeight = 100
const start = Date.parse('2026-12-01T08:00:00.000Z')
const card = { _id: 'card' } as unknown as Card

function createMessage (index: number): Message {
  return {
    id: `m${index}` as Message['id'],
    created: new Date(start + index * minute),
    creator: 'author' as Message['creator'],
    cardId: card._id,
    content: `Message ${index}`,
    type: MessageType.Text,
    reactions: {},
    attachments: [],
    threads: []
  }
}

function createEdit (index: number): Message {
  const update = {
    type: ActivityUpdateType.CollaborativeChange,
    attrKey: 'content',
    prevValue: `v${index}`,
    value: `v${index + 1}`
  }
  return { ...createMessage(index), type: MessageType.Activity, extra: { action: 'update', update } }
}

function targetOf (index: number, id = `m${index}`): MessageTarget {
  return { id: id as MessageTarget['id'], date: new Date(start + index * minute), request: ++requests }
}

let requests = 0
let owned: number | undefined
let stored: Message[] = []
let heights: Record<string, number> = {}
let isHeld = false
let held: Array<() => void> = []
let shown: string[] = []
// Positions of messages whose page is rejected
let rejected: number[] = []
let component: MessagesList | undefined
let scrollDiv: HTMLDivElement
let contentDiv: HTMLDivElement
let resize: () => void = () => {}
let current: { key: string, params: QueryParams, refresh: () => void } | undefined
const onAction = jest.fn()

/** Pages through the stored messages with the window contract of the live query and ignores an equal active query. */
function startQuery (params: QueryParams, onWindow: (window: unknown) => void): boolean {
  const key = JSON.stringify(params) + onWindow.toString()
  if (key === current?.key) return false

  const isAscending = params.order === SortingOrder.Ascending
  const { from, limit } = params
  const split = from !== undefined ? stored.filter((it) => it.created < from).length : isAscending ? 0 : stored.length
  let first = isAscending ? split : Math.max(0, split - limit)
  let last = isAscending ? Math.min(stored.length, split + limit) : split

  const isRejected = (from: number, to: number): boolean => rejected.some((it) => it >= from && it < to)
  const hasError = isRejected(first, last)
  const load = async (from: number, to: number): Promise<void> => {
    await Promise.resolve()
    if (isRejected(from, to)) throw new Error('403')
    first = Math.min(first, from)
    last = Math.max(last, to)
    notify()
  }

  const notify = (): void => {
    if (query !== current) return
    if (hasError) last = first
    const page = stored.slice(first, last)
    onWindow({
      getResult: () => (isAscending ? page : page.reverse()),
      hasNextPage: () => last < stored.length,
      hasPrevPage: () => first > 0,
      hasError: () => hasError,
      loadNextPage: async () => {
        await load(last, Math.min(stored.length, last + limit))
      },
      loadPrevPage: async () => {
        await load(Math.max(0, first - limit), first)
      }
    })
  }
  const query = {
    key,
    params,
    refresh: () => {
      last = Math.min(last, stored.length)
      if (last === stored.length - 1) last++
      notify()
    }
  }
  current = query

  if (isHeld) held.push(notify)
  else void Promise.resolve().then(notify)
  return true
}

async function settle (): Promise<void> {
  for (let i = 0; i < 20; i++) await tick()
  await new Promise((resolve) => setTimeout(resolve, 50))
}

async function release (): Promise<void> {
  isHeld = false
  for (const notify of held.splice(0)) notify()
  await settle()
}

/** Adds a message at the end and reports the new layout like the browser does. */
async function addMessage (index: number, height = messageHeight): Promise<void> {
  heights[`m${index}`] = height
  stored.push(createMessage(index))
  current?.refresh()
  await settle()
  resize()
  await settle()
}

async function removeMessage (id: string): Promise<void> {
  stored = stored.filter((it) => it.id !== id)
  current?.refresh()
  await settle()
}

async function scrollByUser (delta: number): Promise<void> {
  scrollDiv.scrollTo({ top: scrollDiv.scrollTop + delta })
  await settle()
}

async function setTarget (target: MessageTarget | undefined): Promise<void> {
  owned = target?.request
  component?.$set({ target })
  await settle()
}

async function open (props: { target?: MessageTarget } & Record<string, unknown> = {}): Promise<void> {
  owned = props.target?.request
  component = new MessagesList({
    target: contentDiv,
    props: { card, scrollDiv, contentDiv, position: 'end', ...props } as any
  })
  component.$on('action', (event) => {
    onAction(event.detail)
    // The owner takes the target back after every outcome.
    if (event.detail.id === 'messageTarget' && event.detail.request === owned) component?.$set({ target: undefined })
  })
  await settle()
}

function getMessages (): HTMLElement[] {
  return Array.from(contentDiv.querySelectorAll<HTMLElement>('.message'))
}

function getOffset (id: string): number | undefined {
  const messages = getMessages()
  const index = messages.findIndex((it) => it.id === id)
  if (index === -1) return undefined
  return messages.slice(0, index).reduce((sum, it) => sum + (heights[it.id] ?? messageHeight), 0) - scrollDiv.scrollTop
}

function isVisible (id: string): boolean {
  const offset = getOffset(id)
  return offset !== undefined && offset >= 0 && offset < viewHeight
}

function getHeight (): number {
  return getMessages().reduce((sum, it) => sum + (heights[it.id] ?? messageHeight), 0)
}

beforeEach(() => {
  setCurrentAccount({ socialIds: ['me'] } as unknown as Account)
  jest.clearAllMocks()
  mockQuery.mockImplementation(startQuery)
  mockUnsubscribe.mockImplementation(() => {
    current = undefined
  })
  stored = Array.from({ length: 200 }, (_, index) => createMessage(index))
  heights = {}
  current = undefined
  isHeld = false
  held = []
  shown = []
  rejected = []
  jest.spyOn(console, 'error').mockImplementation(() => {})

  scrollDiv = document.createElement('div')
  contentDiv = document.createElement('div')
  scrollDiv.appendChild(contentDiv)
  document.body.appendChild(scrollDiv)
  Object.defineProperty(scrollDiv, 'scrollHeight', { get: getHeight })
  Object.defineProperty(scrollDiv, 'clientHeight', { value: viewHeight })
  const scroll = ({ top }: { top: number }): void => {
    scrollDiv.scrollTop = Math.max(0, Math.min(top, getHeight() - viewHeight))
    scrollDiv.dispatchEvent(new Event('scroll'))
  }
  Object.assign(scrollDiv, { scrollTo: scroll, scroll })

  const observer = { observe: jest.fn(), unobserve: jest.fn(), disconnect: jest.fn() }
  Object.assign(globalThis, {
    IntersectionObserver: jest.fn(() => observer),
    ResizeObserver: jest.fn((callback: () => void) => {
      resize = callback
      return observer
    })
  })
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return { top: getOffset(this.id) ?? 0 } as unknown as DOMRect
  }
  Element.prototype.animate = function (this: Element) {
    shown.push(this.id)
    return {} as unknown as Animation
  }
})

afterEach(() => {
  component?.$destroy()
  component = undefined
  scrollDiv.remove()
})

describe('MessagesList target', () => {
  it('opens the end of the card without a target', async () => {
    await open()

    expect(isVisible('m199')).toBe(true)
    expect(getOffset('m60')).toBeUndefined()
    expect(shown).toEqual([])
  })

  it.each([0, 1, 60, 198, 199])('shows message %i of 200 with the messages before it', async (index) => {
    await open({ target: targetOf(index) })

    expect(isVisible(`m${index}`)).toBe(true)
    expect(shown).toEqual([`m${index}`])
    if (index > 0) expect(getOffset(`m${index - 1}`)).toBeDefined()
    expect(onAction).toHaveBeenCalledWith({ id: 'messageTarget', request: requests, shown: true })
  })

  it('shows the entry that contains a merged change', async () => {
    stored.splice(60, 3, createEdit(60), createEdit(61), createEdit(62))
    await open({ target: targetOf(62) })

    expect(shown).toEqual(['m60'])
  })

  it('opens the end of the card when the message is missing', async () => {
    await open({ target: targetOf(60, 'removed"]') })

    expect(onAction).toHaveBeenCalledWith({ id: 'messageTarget', request: requests, shown: false })
    expect(shown).toEqual([])
    expect(isVisible('m199')).toBe(true)
  })

  it('lets the last target win while the first one is loading', async () => {
    isHeld = true
    await open({ target: targetOf(20) })
    await setTarget(targetOf(120))
    await release()

    expect(shown).toEqual(['m120'])
    expect(isVisible('m120')).toBe(true)
    expect(getOffset('m20')).toBeUndefined()
  })

  it('does not load a pending target again when its props are cloned', async () => {
    isHeld = true
    const target = targetOf(60)
    await open({ target })
    await setTarget({ ...target })
    expect(held).toHaveLength(1)

    await release()
    expect(shown).toEqual(['m60'])
  })

  it('shows the same message again for a new request', async () => {
    await open({ target: targetOf(60) })
    await scrollByUser(300)
    expect(isVisible('m60')).toBe(false)

    await setTarget(targetOf(60))
    expect(isVisible('m60')).toBe(true)
    expect(shown).toEqual(['m60', 'm60'])
  })

  it('opens the end of the card when the target is dropped while it is loading', async () => {
    isHeld = true
    await open({ target: targetOf(60) })
    await setTarget(undefined)
    await release()

    expect(shown).toEqual([])
    expect(isVisible('m199')).toBe(true)
  })

  it('opens the card when a removed message is requested again', async () => {
    await open({ target: targetOf(60) })
    await removeMessage('m60')

    await setTarget(targetOf(60))
    expect(shown).toEqual(['m60'])
    expect(isVisible('m199')).toBe(true)
  })

  it('opens the first unread message when a missing message was created at the last view', async () => {
    const lastView = new Date(start + 60 * minute)
    const context = { id: 'context', lastView, lastUpdate: new Date(start + 199 * minute) }
    await open({ target: targetOf(60, 'removed'), context })

    expect(getOffset('m61')).toBeDefined()
    expect(shown).toEqual([])
  })

  it.each([0, -30])('keeps a message at the end in view after scrolling by %i px', async (delta) => {
    await open({ target: targetOf(199) })
    await scrollByUser(delta)
    const offset = getOffset('m199')

    await addMessage(200, 500)

    expect(getOffset('m200')).toBeDefined()
    expect(getOffset('m199')).toBe(offset)
  })

  it('follows new messages again after the user returned to the end', async () => {
    await open({ target: targetOf(199) })
    await scrollByUser(-40)
    await scrollByUser(40)

    await addMessage(200)
    expect(isVisible('m200')).toBe(true)
  })

  it('follows new messages again after scrolling down on request', async () => {
    await open({ target: targetOf(199) })
    await scrollByUser(-40)
    component?.scrollDown()
    await settle()

    await addMessage(200)
    expect(isVisible('m200')).toBe(true)
  })

  it('shows the message when others arrive while it is loading', async () => {
    isHeld = true
    await open({ target: targetOf(60) })
    stored.push(createMessage(200))
    await release()

    expect(shown).toEqual(['m60'])
    expect(isVisible('m60')).toBe(true)
  })

  it('shows a readable message when the page before it is rejected', async () => {
    rejected = [59]
    await open({ target: targetOf(60) })

    expect(shown).toEqual(['m60'])
    expect(isVisible('m60')).toBe(true)
  })

  it('opens the end of the card when the page of the message is rejected', async () => {
    rejected = [60]
    await open({ target: targetOf(60) })

    expect(shown).toEqual([])
    expect(isVisible('m199')).toBe(true)
  })

  it('ignores a rejected page of an earlier target', async () => {
    isHeld = true
    rejected = [20]
    await open({ target: targetOf(20) })
    await setTarget(targetOf(120))
    await release()

    expect(shown).toEqual(['m120'])
    expect(isVisible('m120')).toBe(true)
  })

  it('acknowledges reactions outside of the view only for the down button', async () => {
    const reaction = { id: 'reaction', contextId: 'context', messageId: 'm160', type: NotificationType.Reaction }
    mockNotificationsQuery.mockImplementation((_, onResult) => onResult({ getResult: () => [reaction] }))
    const lastView = new Date(start + 199 * minute)
    await open({ context: { id: 'context', lastView, lastUpdate: lastView } })
    await scrollByUser(-200)

    component?.scrollToEnd()
    await settle()
    expect(isVisible('m199')).toBe(true)
    expect(mockUpdateNotifications).not.toHaveBeenCalled()

    component?.scrollDown()
    expect(mockUpdateNotifications).toHaveBeenCalledWith('context', { id: 'reaction' }, true)
  })
})
