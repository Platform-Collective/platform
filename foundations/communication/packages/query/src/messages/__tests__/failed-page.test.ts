// SPDX-License-Identifier: EPL-2.0
import type { FindClient } from '@hcengineering/communication-sdk-types'
import { MessageType, SortingOrder, type Message, type Window } from '@hcengineering/communication-types'
import type { HulylakeWorkspaceClient } from '@hcengineering/hulylake-client'

import { LiveQueries } from '../../lq'
import type { MessageQueryParams } from '../../types'

const perBlob = 10
const count = 30
const time = (index: number): Date => new Date(Date.UTC(2026, 0, 1, 0, index))
const client = {
  subscribeCard: jest.fn(async () => {}),
  unsubscribeCard: jest.fn(async () => {})
} as unknown as FindClient

/** Three blobs with ten messages each. Blobs in the returned set are rejected. */
function createStore (): { queries: LiveQueries, rejected: Set<string>, requests: string[] } {
  const rejected = new Set<string>()
  const requests: string[] = []
  const getJson = async (key: string): Promise<{ body: unknown }> => {
    requests.push(key)
    const blob = key.split('/')[2]
    if (rejected.has(blob)) throw new Error('403')
    const body: Record<string, unknown> = {}
    if (blob === 'groups') {
      for (let first = 0; first < count; first += perBlob) {
        const blobId = `b${first / perBlob}`
        body[blobId] = { blobId, count: perBlob, fromDate: time(first), toDate: time(first + perBlob - 1) }
      }
      return { body }
    }
    const first = Number(blob.slice(1)) * perBlob
    for (let index = first; index < first + perBlob; index++) {
      body[`m${index}`] = {
        id: `m${index}`,
        cardId: 'card',
        created: time(index),
        creator: 'author',
        type: MessageType.Text,
        content: '',
        extra: {},
        reactions: {},
        attachments: {},
        threads: {}
      }
    }
    return { body: { cardId: 'card', messages: body } }
  }
  return { queries: new LiveQueries(client, { getJson } as unknown as HulylakeWorkspaceClient), rejected, requests }
}

function paramsFrom (index: number): MessageQueryParams {
  return { cardId: 'card' as Message['cardId'], order: SortingOrder.Ascending, limit: 5, from: time(index) }
}

const settle = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 10))
}
const ids = (window: Window<Message> | undefined): string[] | undefined => window?.getResult().map((it) => it.id)

beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  jest.restoreAllMocks()
})

test('reports a rejected first page and loads it for the next subscriber', async () => {
  const { queries, rejected } = createStore()
  const seen: Array<Window<Message>> = []
  rejected.add('b1')
  const subscription = queries.queryMessages(paramsFrom(12), (window) => seen.push(window))
  await settle()

  expect(seen).toHaveLength(1)
  expect(seen[0].hasError()).toBe(true)
  subscription.unsubscribe(false)

  rejected.clear()
  const retried: Array<Window<Message>> = []
  queries.queryMessages(paramsFrom(12), (window) => retried.push(window))
  await settle()

  expect(retried.at(-1)?.hasError()).toBe(false)
  expect(ids(retried.at(-1))).toEqual(['m12', 'm13', 'm14', 'm15', 'm16'])
  expect(seen).toHaveLength(1)
})

test('keeps the loaded messages when the previous page is rejected and loads it again', async () => {
  const { queries, rejected } = createStore()
  const seen: Array<Window<Message>> = []
  rejected.add('b0')
  queries.queryMessages(paramsFrom(10), (window) => seen.push(window))
  await settle()
  expect(ids(seen.at(-1))).toEqual(['m10', 'm11', 'm12', 'm13', 'm14'])

  await expect(seen.at(-1)?.loadPrevPage()).rejects.toThrow('403')
  await seen.at(-1)?.loadNextPage()
  expect(ids(seen.at(-1))).toHaveLength(10)

  rejected.clear()
  await seen.at(-1)?.loadPrevPage()
  expect(ids(seen.at(-1))?.slice(0, 6)).toEqual(['m5', 'm6', 'm7', 'm8', 'm9', 'm10'])
})

test('retries a failed refresh for the next subscriber', async () => {
  const { queries, rejected, requests } = createStore()
  const seen: Array<Window<Message>> = []
  const subscription = queries.queryMessages(paramsFrom(10), (window) => seen.push(window))
  await settle()
  expect(ids(seen.at(-1))).toEqual(['m10', 'm11', 'm12', 'm13', 'm14'])

  rejected.add('b1')
  await queries.refresh()
  subscription.unsubscribe(false)
  rejected.clear()

  const retried: Array<Window<Message>> = []
  queries.queryMessages(paramsFrom(10), (window) => retried.push(window))
  await settle()

  expect(retried).toHaveLength(1)
  expect(retried[0].hasError()).toBe(false)
  expect(ids(retried[0])).toEqual(['m10', 'm11', 'm12', 'm13', 'm14'])
  expect(seen).toHaveLength(2)
  expect(requests.filter((key) => key.endsWith('/b1'))).toHaveLength(3)
})

test('reloads on a second refresh after a failure with an active subscriber', async () => {
  const { queries, rejected, requests } = createStore()
  const seen: Array<Window<Message>> = []
  queries.queryMessages(paramsFrom(10), (window) => seen.push(window))
  await settle()
  expect(seen).toHaveLength(1)

  rejected.add('b1')
  await queries.refresh()

  expect(seen).toHaveLength(2)
  expect(ids(seen[1])).toEqual([])
  expect(seen[1].hasError()).toBe(true)

  rejected.clear()
  await queries.refresh()
  await settle()

  expect(seen).toHaveLength(3)
  expect(seen[2].hasError()).toBe(false)
  expect(ids(seen[2])).toEqual(['m10', 'm11', 'm12', 'm13', 'm14'])
  expect(requests.filter((key) => key.endsWith('/b1'))).toHaveLength(3)
})
