/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { type Location, location } from '@hcengineering/ui'
import { getObjectLinkId, parseLinkId } from '@hcengineering/view-resources'
import type { Writable } from 'svelte/store'
import { openChannel } from '../../../navigation'
import Chat from '../Chat.svelte'
import { chatSpy } from './mocks/chatSpy'

type OnResult = (result: unknown[]) => void
interface Subscription {
  key: string
  _id: string
  _class: string
  onResult: OnResult
}
const mockQueries: { active: Subscription | undefined } = { active: undefined }

jest.mock('@hcengineering/ui', () => {
  const { writable } = jest.requireActual('svelte/store')
  return {
    location: writable({ path: [] }),
    deviceOptionsStore: writable({ navigator: { visible: true, direction: 'vertical', float: false } }),
    defineSeparators: jest.fn(),
    getCurrentLocation: jest.fn(),
    navigate: jest.fn(),
    restoreLocation: jest.fn(),
    Component: jest.requireActual('../../chat-message/__tests__/mocks/EmptyMock.svelte').default,
    Separator: jest.requireActual('../../chat-message/__tests__/mocks/EmptyMock.svelte').default
  }
})
jest.mock('@hcengineering/presentation', () => ({
  getClient: () => ({ getModel: () => ({ findAllSync: () => [] }) }),
  // Like the real live query: one active subscription, equivalent queries keep it, results arrive later.
  createQuery: () => ({
    query: (_class: string, query: { _id: string }, onResult: OnResult) => {
      const key = `${_class} ${query._id} ${onResult.toString()}`
      if (mockQueries.active?.key === key) return false
      mockQueries.active = { key, _id: query._id, _class, onResult }
      return true
    },
    unsubscribe: () => {
      mockQueries.active = undefined
    }
  })
}))
jest.mock('@hcengineering/notification-resources', () => ({
  InboxNotificationsClientImpl: {
    getClient: () => ({ contextByDoc: jest.requireActual('svelte/store').writable(new Map()) })
  }
}))
jest.mock('@hcengineering/chunter', () => ({ chunterId: 'chunter' }))
jest.mock('@hcengineering/view', () => ({
  __esModule: true,
  default: { mixin: { LinkIdProvider: 'view:mixin:LinkIdProvider' } },
  decodeObjectURI: (value: string) => value.split('|')
}))
jest.mock('@hcengineering/view-resources', () => ({ parseLinkId: jest.fn(), getObjectLinkId: jest.fn() }))
jest.mock('@hcengineering/attachment-resources', () => ({ loadSavedAttachments: jest.fn() }))
jest.mock('../navigator/ChatNavigator.svelte', () => jest.requireActual('./mocks/ChatNavigatorMock.svelte'))
jest.mock('../../ChannelView.svelte', () => jest.requireActual('./mocks/ChannelViewMock.svelte'))
jest.mock('../utils', () => ({ chatSpecials: [{ id: 'threads', component: 'threads' }] }))
jest.mock('../../../navigation', () => ({ openChannel: jest.fn(), openThreadInSidebar: jest.fn() }))

const issue = 'TSK-1|tracker:class:Issue'
const channel = 'general|chunter:class:Channel'

let lookups: Array<{ id: string, resolve: () => void }> = []
let target: HTMLDivElement
let chat: Chat

async function flush (): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

async function open (id: string, thread?: string): Promise<void> {
  const path = ['workbench', 'ws', 'chunter', id]
  if (thread !== undefined) path.push(thread)
  ;(location as unknown as Writable<Location>).set({ path })
  await flush()
}

// Lets the oldest or the newest lookup of a link id finish; the document id is the link id with a prefix.
async function resolveLink (id: string, which: 'oldest' | 'newest' = 'oldest'): Promise<void> {
  const matching = lookups.filter((lookup) => lookup.id === id)
  const lookup = which === 'oldest' ? matching[0] : matching[matching.length - 1]
  if (lookup === undefined) throw new Error(`No pending lookup for ${id}`)
  lookups = lookups.filter((it) => it !== lookup)
  lookup.resolve()
  await flush()
}

// Delivers a result to a subscription; a released one ignores it, as the real live query does.
async function deliver (subscription: Subscription | undefined, title = ''): Promise<void> {
  if (subscription === undefined) throw new Error('No subscription')
  if (mockQueries.active === subscription) {
    subscription.onResult([{ _id: subscription._id, _class: subscription._class, title }])
  }
  await flush()
}

async function openLoaded (uri: string): Promise<Subscription> {
  await open(uri)
  await resolveLink(uri.split('|')[0], 'newest')
  const subscription = mockQueries.active
  await deliver(subscription)
  return subscription as Subscription
}

function shown (selector: string): string | undefined {
  return target.querySelector(selector)?.textContent ?? undefined
}

// Presses Send if a composer is on screen and returns who received the message.
function send (): string[] {
  chatSpy.sent = []
  target.querySelector<HTMLButtonElement>('.sendMock')?.click()
  return chatSpy.sent
}

beforeEach(async () => {
  lookups = []
  mockQueries.active = undefined
  ;(parseLinkId as jest.Mock).mockImplementation(
    async (_providers: unknown, id: string) =>
      await new Promise((resolve) => {
        lookups.push({
          id,
          resolve: () => {
            resolve(`doc-${id}`)
          }
        })
      })
  )
  ;(getObjectLinkId as jest.Mock).mockImplementation(async (_providers: unknown, _id: string) => _id.slice(4))
  ;(openChannel as jest.Mock).mockImplementation((id: string, _class: string) => {
    void open(`${id}|${_class}`)
  })
  await open('')
  target = document.createElement('div')
  chat = new Chat({ target })
  await flush()
})

afterEach(() => {
  chat.$destroy()
})

describe('Chat conversation switching', () => {
  it('shows a conversation once its link id is resolved', async () => {
    await openLoaded(issue)
    expect(shown('.channelViewMock')).toBe('doc-TSK-1')
    expect(send()).toEqual(['doc-TSK-1'])
  })

  it('keeps the latest conversation when an earlier link id resolves later', async () => {
    await open(issue)
    await openLoaded(channel)
    expect(send()).toEqual(['doc-general'])

    await resolveLink('TSK-1')
    await deliver(mockQueries.active)
    expect(send()).toEqual(['doc-general'])
  })

  it('ignores a link id that resolves after a special view was opened', async () => {
    await open(issue)
    await open('threads')
    await resolveLink('TSK-1')
    expect(mockQueries.active).toBeUndefined()
    expect(shown('.chatNavigatorMock')).toBe('')
  })

  it('takes the previous composer away while going back to another conversation', async () => {
    const previous = await openLoaded(channel)
    await open(issue)
    expect(send()).toEqual([])

    await deliver(previous, 'late')
    expect(send()).toEqual([])

    await resolveLink('TSK-1')
    await deliver(mockQueries.active)
    expect(send()).toEqual(['doc-TSK-1'])
  })

  it('ignores a late result of the previous conversation after a selection in the navigator', async () => {
    const previous = await openLoaded(channel)
    chatSpy.select({ _id: 'doc-TSK-1', _class: 'tracker:class:Issue' })
    await flush()
    expect(send()).toEqual(['doc-TSK-1'])

    await deliver(previous, 'late')
    expect(send()).toEqual(['doc-TSK-1'])

    await resolveLink('TSK-1', 'newest')
    await deliver(mockQueries.active, 'loaded')
    expect(send()).toEqual(['doc-TSK-1'])
    expect(shown('.titleMock')).toBe('loaded')
  })

  it('returns to the first conversation when the lookups finish out of order', async () => {
    const first = await openLoaded(issue)
    await open(channel)
    await open(issue)
    expect(send()).toEqual([])

    await resolveLink('TSK-1', 'newest')
    const reopened = mockQueries.active
    expect(reopened).not.toBe(first)
    await deliver(reopened)
    expect(send()).toEqual(['doc-TSK-1'])

    await resolveLink('general')
    await deliver(first, 'late')
    await deliver(mockQueries.active, 'updated')
    expect(send()).toEqual(['doc-TSK-1'])
    expect(shown('.titleMock')).toBe('updated')
  })

  it('keeps the composer and its text when the same conversation is opened again', async () => {
    const subscription = await openLoaded(issue)
    const composer = target.querySelector<HTMLInputElement>('.composerMock')
    if (composer === null) throw new Error('No composer')
    composer.value = 'unsent text'

    await open(issue, 'thread-1')
    expect(target.querySelector('.composerMock')).toBe(composer)
    chatSpy.select({ _id: 'doc-TSK-1', _class: 'tracker:class:Issue' })
    await flush()
    await resolveLink('TSK-1', 'newest')

    await deliver(subscription, 'updated')
    expect(target.querySelector('.composerMock')).toBe(composer)
    expect(composer.value).toBe('unsent text')
    expect(shown('.titleMock')).toBe('updated')
    expect(send()).toEqual(['doc-TSK-1'])
  })
})
