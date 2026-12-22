/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { type Location, location } from '@hcengineering/ui'
import { parseLinkId } from '@hcengineering/view-resources'
import type { Writable } from 'svelte/store'
import Chat from '../Chat.svelte'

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
  // Answers every query at once with a document that carries the requested id.
  createQuery: () => ({
    query: (_class: string, query: { _id: string }, onResult: (result: unknown[]) => void) => {
      onResult([{ _id: query._id, _class }])
    },
    unsubscribe: jest.fn()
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

const pending = new Map<string, () => void>()
let target: HTMLDivElement
let chat: Chat

async function flush (): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

async function open (id: string): Promise<void> {
  ;(location as unknown as Writable<Location>).set({ path: ['workbench', 'ws', 'chunter', id] })
  await flush()
}

// Lets the lookup of a link id finish; the document id is the link id with a prefix.
async function resolveLink (id: string): Promise<void> {
  const resolve = pending.get(id)
  if (resolve === undefined) throw new Error(`No pending lookup for ${id}`)
  resolve()
  await flush()
}

function shown (selector: string): string | undefined {
  return target.querySelector(selector)?.textContent ?? undefined
}

beforeEach(async () => {
  pending.clear()
  ;(parseLinkId as jest.Mock).mockImplementation(
    async (_providers: unknown, id: string) =>
      await new Promise((resolve) => {
        pending.set(id, () => {
          resolve(`doc-${id}`)
        })
      })
  )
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
    await open(issue)
    await resolveLink('TSK-1')
    expect(shown('.channelViewMock')).toBe('doc-TSK-1')
  })

  it('keeps the latest conversation when an earlier link id resolves later', async () => {
    await open(issue)
    await open(channel)
    await resolveLink('general')
    expect(shown('.channelViewMock')).toBe('doc-general')

    await resolveLink('TSK-1')
    expect(shown('.channelViewMock')).toBe('doc-general')
  })

  it('ignores a link id that resolves after a special view was opened', async () => {
    await open(issue)
    await open('threads')
    await resolveLink('TSK-1')
    expect(shown('.chatNavigatorMock')).toBe('')
  })
})
