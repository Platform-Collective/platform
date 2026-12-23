// SPDX-License-Identifier: EPL-2.0

import type { ChatMessage } from '@hcengineering/chunter'
import type { DocumentQuery, FindPageOptions, FindPageResult, PersonId } from '@hcengineering/core'
import { MessageSearch, type MessageSearchState } from '../message-search'

jest.mock('@hcengineering/core', () => ({ SortingOrder: { Ascending: 1, Descending: -1 } }), { virtual: true })

const all = Array.from({ length: 220 }, (_, i) => ({
  _id: i.toString(16).padStart(8, '0'),
  createdOn: 1000,
  createdBy: 'sender'
})) as ChatMessage[]
const query: DocumentQuery<ChatMessage> = {
  $search: 'agreement',
  createdOn: { $gte: 100, $lt: 2000 },
  createdBy: { $in: ['sender' as PersonId] }
}
const deferred = <T> (): { promise: Promise<T>, resolve: (value: T) => void, reject: (error: Error) => void } => {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((_resolve, _reject) => {
    resolve = _resolve
    reject = _reject
  })
  void promise.catch(() => {})
  return { promise, resolve, reject }
}

function page (messages: ChatMessage[], options: FindPageOptions<ChatMessage>): FindPageResult<ChatMessage> {
  const sorted = [...messages].sort(
    (left, right) =>
      (right.createdOn ?? 0) - (left.createdOn ?? 0) || right._id.localeCompare(left._id)
  )
  const offset = options.cursor === undefined ? 0 : Number.parseInt(options.cursor, 10)
  const docs = sorted.slice(offset, offset + options.limit)
  const nextOffset = offset + docs.length
  return {
    docs,
    ...(nextOffset < sorted.length ? { nextCursor: String(nextOffset) } : {})
  }
}

describe('message search', () => {
  let state: MessageSearchState
  let find: jest.Mock<
    Promise<FindPageResult<ChatMessage>>,
    [DocumentQuery<ChatMessage>, FindPageOptions<ChatMessage>]
  >
  let errors: jest.Mock
  let search: MessageSearch

  beforeEach(() => {
    state = { messages: [], loading: false, hasMore: false }
    find = jest.fn(async (_filter: DocumentQuery<ChatMessage>, options: FindPageOptions<ChatMessage>) =>
      page(all, options)
    )
    errors = jest.fn()
    search = new MessageSearch(
      find,
      (next) => {
        state = next
      },
      errors
    )
  })

  it('loads all 220 equal-time matches in pages, with stable order and no duplicates', async () => {
    await search.setQuery(query)
    expect(state.messages).toHaveLength(100)
    expect(state.hasMore).toBe(true)
    await search.loadMore()
    expect(state.messages).toHaveLength(200)
    expect(state.hasMore).toBe(true)
    await search.loadMore()
    expect(state.messages).toEqual([...all].reverse())
    expect(new Set(state.messages.map((it) => it._id)).size).toBe(220)
    expect(state.hasMore).toBe(false)
    await search.loadMore()
    expect(find).toHaveBeenCalledTimes(3)
    expect(find.mock.calls.map((call) => call[1].limit)).toEqual([100, 100, 100])
    expect(find.mock.calls.map((call) => call[0])).toEqual([query, query, query])
    expect(find.mock.calls.map((call) => call[1].cursor)).toEqual([undefined, '100', '200'])
    for (const [, options] of find.mock.calls) {
      expect(options.sort).toEqual({ createdOn: -1, _id: -1 })
    }
  })

  it('follows the cursor when messages have no creation time', async () => {
    const available = Array.from({ length: 101 }, (_, i) => ({
      _id: `missing-time-${i.toString().padStart(3, '0')}`,
      createdBy: 'sender'
    })) as ChatMessage[]
    find.mockImplementation(async (_query, options) => page(available, options))

    await search.setQuery(query)
    await search.loadMore()

    expect(state.messages).toHaveLength(101)
    expect(new Set(state.messages.map((it) => it._id)).size).toBe(101)
    expect(find.mock.calls.map((call) => call[1].cursor)).toEqual([undefined, '100'])
  })

  it('clears results without loading when all search criteria are removed', async () => {
    await search.setQuery(query)
    find.mockClear()
    await search.setQuery({})
    expect(find).not.toHaveBeenCalled()
    expect(state).toEqual({ messages: [], loading: false, hasMore: false })
  })

  it('stops at 1,000 messages even when more results are available', async () => {
    const available = Array.from({ length: 1001 }, (_, i) => ({
      _id: `capped-${i.toString().padStart(4, '0')}`,
      createdOn: 1000 + i,
      createdBy: 'sender'
    })) as ChatMessage[]
    find.mockImplementation(async (_query, options) => page(available, options))
    await search.setQuery(query)
    let clicks = 0
    while (state.hasMore && clicks < 12) {
      await search.loadMore()
      clicks++
    }
    expect(state.messages).toHaveLength(1000)
    expect(new Set(state.messages.map((it) => it._id)).size).toBe(1000)
    expect(state.messages.map((it) => it._id)).toEqual(
      [...available].reverse().slice(0, 1000).map((it) => it._id)
    )
    expect(state.hasMore).toBe(false)
    expect(find).toHaveBeenCalledTimes(10)
  })

  it('does not offer another page for exactly 100 results or an empty result', async () => {
    find.mockResolvedValueOnce({ docs: all.slice(0, 100) }).mockResolvedValueOnce({ docs: [] })
    await search.setQuery(query)
    expect(state.hasMore).toBe(false)
    await search.setQuery({ createdBy: 'nobody' as PersonId })
    expect(state).toEqual({ messages: [], loading: false, hasMore: false })
  })

  it('resets the page window and clears old results when text or filters change', async () => {
    await search.setQuery(query)
    await search.loadMore()
    const pending = deferred<FindPageResult<ChatMessage>>()
    find.mockReturnValueOnce(pending.promise)
    const changed = { ...query, createdOn: { $gte: 1500 } }
    const waiting = search.setQuery(changed)
    expect(state.messages).toEqual([])
    expect(state.loading).toBe(true)
    pending.resolve({ docs: [all[0]] })
    await waiting
    expect(find.mock.lastCall).toEqual([
      changed,
      { sort: { createdOn: -1, _id: -1 }, limit: 100, cursor: undefined }
    ])
    expect(state.messages).toEqual([all[0]])
  })

  it('ignores a delayed old search response', async () => {
    const pending = deferred<FindPageResult<ChatMessage>>()
    find.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ docs: [all[1]] })
    const old = search.setQuery(query)
    await search.setQuery({ $search: 'new' })
    pending.resolve({ docs: [all[0]] })
    await old
    expect(state.messages).toEqual([all[1]])
  })

  it('ignores an old page and its error after a filter change', async () => {
    await search.setQuery(query)
    const pending = deferred<FindPageResult<ChatMessage>>()
    find.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ docs: [all[1]] })
    const more = search.loadMore()
    await search.setQuery({ createdBy: 'other' as PersonId })
    pending.reject(new Error('old request'))
    await more
    expect(state.messages).toEqual([all[1]])
    expect(errors).not.toHaveBeenCalled()
  })

  it('reports failure, retains the window and allows retry without skipping a page', async () => {
    await search.setQuery(query)
    find.mockRejectedValueOnce(new Error('offline'))
    await search.loadMore()
    expect(errors).toHaveBeenCalledTimes(1)
    expect(state.messages).toHaveLength(100)
    expect(state.loading).toBe(false)
    expect(state.hasMore).toBe(true)
    await search.loadMore()
    expect(state.messages).toHaveLength(200)
    expect(find.mock.calls.map((call) => call[1].limit)).toEqual([100, 100, 100])
    expect(find.mock.calls.map((call) => call[1].cursor)).toEqual([undefined, '100', '100'])
  })

  it('coalesces repeated load-more clicks while a request is pending', async () => {
    await search.setQuery(query)
    const pending = deferred<FindPageResult<ChatMessage>>()
    find.mockReturnValueOnce(pending.promise)
    const more = search.loadMore()
    await search.loadMore()
    expect(find).toHaveBeenCalledTimes(2)
    pending.resolve({ docs: all.slice(100, 200), nextCursor: '200' })
    await more
  })

  it('does not publish after the component is destroyed', async () => {
    const pending = deferred<FindPageResult<ChatMessage>>()
    find.mockReturnValueOnce(pending.promise)
    const waiting = search.setQuery(query)
    search.destroy()
    const before = state
    pending.resolve({ docs: all.slice(0, 100), nextCursor: '100' })
    await waiting
    expect(state).toBe(before)
  })
})
