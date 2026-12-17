// SPDX-License-Identifier: EPL-2.0

import type { Doc, Ref, Space } from '@hcengineering/core'
import {
  getChatNavQueries,
  getChatNavQuery,
  mergeChatNavResults,
  type ChatNavContext,
  type ChatNavResult
} from './chat-nav-query'

jest.mock(
  '@hcengineering/core',
  () => ({
    __esModule: true,
    default: { space: { Space: 'core-space' } },
    SortingOrder: { Ascending: 1, Descending: -1 }
  }),
  { virtual: true }
)

const ids = Array.from({ length: 60 }, (_, index) => `document-${index}` as Ref<Doc>)

function findDocuments (
  contextIds: Ref<Doc>[],
  limit: number,
  availableIds = contextIds
): {
  docs: Ref<Doc>[]
  total: number
} {
  const { query, options } = getChatNavQuery(contextIds, false, limit)
  const filter = query._id as { $in: Ref<Doc>[] }
  const matches = availableIds.filter((id) => filter.$in.includes(id))
  const docs = options.limit === undefined ? matches : matches.slice(0, options.limit)

  expect(options.total).toBe(true)
  return { docs, total: matches.length }
}

describe('chat sidebar section queries', () => {
  it('keeps six eligible documents in the total so Show More is available', () => {
    const result = findDocuments(ids.slice(0, 6), 5)

    expect(result.docs).toEqual(ids.slice(0, 5))
    expect(result.total).toBe(6)
    expect(result.total > result.docs.length).toBe(true)

    const expanded = findDocuments(ids.slice(0, 6), 55)
    expect(expanded.docs).toEqual(ids.slice(0, 6))
    expect(expanded.total > expanded.docs.length).toBe(false)
  })

  it('retains the total while Show More increases the limit by 50', () => {
    for (const limit of [5, 55, 105]) {
      const result = findDocuments(ids, limit)

      expect(result.docs).toEqual(ids.slice(0, limit))
      expect(result.total).toBe(60)
      expect(result.total > result.docs.length).toBe(limit < ids.length)
    }
  })

  it('fills the section even when the first context IDs no longer resolve to documents', () => {
    const result = findDocuments(ids.slice(0, 11), 5, ids.slice(5, 11))

    expect(result.docs).toEqual(ids.slice(5, 10))
    expect(result.total).toBe(6)
  })

  it('does not offer Show More when all matching documents fit', () => {
    const result = findDocuments(ids.slice(0, 5), 5)

    expect(result.docs).toEqual(ids.slice(0, 5))
    expect(result.total > result.docs.length).toBe(false)
  })

  it('leaves space queries unlimited and keeps the active-space filters', () => {
    expect(getChatNavQuery(ids, true, -1)).toEqual({
      query: { _id: { $in: ids }, space: 'core-space' as Ref<Space>, archived: false },
      options: { total: true }
    })
  })

  describe('unread documents', () => {
    const context = (id: Ref<Doc>, unread: boolean, updated = 0): ChatNavContext => ({
      objectId: id,
      lastUpdateTimestamp: unread ? updated + 10 : updated,
      lastViewedTimestamp: updated
    })

    // Runs every query against the available documents, as the navigator does, and merges the results.
    function findVisible (contexts: ChatNavContext[], limit: number): { docs: Ref<Doc>[], total: number } {
      const docs: Ref<Doc>[] = []
      let total = 0
      for (const { query, options } of getChatNavQueries(contexts, false, limit)) {
        const filter = query._id as { $in: Ref<Doc>[] }
        const matches = ids.filter((id) => filter.$in.includes(id))
        docs.push(...(options.limit === undefined ? matches : matches.slice(0, options.limit)))
        total += matches.length
      }
      return { docs, total }
    }

    it('shows an unread document that would otherwise come last behind Show More', () => {
      const contexts = ids.slice(0, 8).map((id, index) => context(id, index === 7, index))
      const result = findVisible(contexts, 5)

      expect(result.docs).toContain(ids[7])
      expect(result.docs).toHaveLength(6)
      expect(result.total).toBe(8)
    })

    it('caps the unread documents at the unread limit', () => {
      const contexts = ids.slice(0, 30).map((id, index) => context(id, true, index))
      const queries = getChatNavQueries(contexts, false, 5, 20)

      expect(queries).toHaveLength(1)
      expect(queries[0].part).toBe('unread')
      expect(queries[0].options.limit).toBe(20)
      expect(queries[0].options.sort).toEqual({ modifiedOn: -1 })
      expect(getChatNavQueries(contexts, false, 5)[0].options.limit).toBe(100)
    })

    it('sorts the limited read documents by modification time', () => {
      const contexts = ids.slice(0, 8).map((id) => context(id, false))
      expect(getChatNavQueries(contexts, false, 5)[0].options.sort).toEqual({ modifiedOn: -1 })
    })

    it('loads the unread documents and limits the read ones', () => {
      const contexts = ids.slice(0, 12).map((id, index) => context(id, index >= 9, index))
      const result = findVisible(contexts, 5)

      expect(result.docs).toEqual(expect.arrayContaining(ids.slice(9, 12)))
      expect(result.docs).toHaveLength(8)
      expect(result.total).toBe(12)
    })

    it('does not let unread contexts without documents take up places of read ones', () => {
      const contexts = [...ids.slice(0, 8).map((id) => context(id, false)), context('missing' as Ref<Doc>, true)]
      const result = findVisible(contexts, 5)

      expect(result.docs).toHaveLength(5)
      expect(result.total).toBe(8)
    })

    it('keeps the plain limited query when nothing is unread', () => {
      const result = findVisible(
        ids.slice(0, 8).map((id) => context(id, false)),
        5
      )

      expect(result.docs).toHaveLength(5)
      expect(result.total).toBe(8)
    })
  })

  describe('merging section parts', () => {
    const part = (names: string[], total = names.length): ChatNavResult => ({
      docs: names.map((name) => ({ _id: name }) as unknown as Doc),
      total
    })

    it('keeps only the first occurrence of a document reported by two parts', () => {
      const merged = mergeChatNavResults(['unread', 'rest'], {
        unread: part(['a', 'b']),
        rest: part(['b', 'c'])
      })
      expect(merged?.docs.map((it) => it._id)).toEqual(['a', 'b', 'c'])
    })

    it('waits until every active part has loaded', () => {
      expect(mergeChatNavResults(['unread', 'rest'], { unread: part(['a']) })).toBeUndefined()
    })

    it('refreshes when only one part changes and the other one is kept', () => {
      const kept = { unread: part(['u1']) }
      const first = mergeChatNavResults(['unread', 'rest'], { ...kept, rest: part(['r1'], 3) })
      expect(first?.docs.map((it) => it._id)).toEqual(['u1', 'r1'])
      expect(first?.total).toBe(4)

      // Only the read part reports again; the unread result is the retained one
      const second = mergeChatNavResults(['unread', 'rest'], { ...kept, rest: part(['r1', 'r2'], 3) })
      expect(second?.docs.map((it) => it._id)).toEqual(['u1', 'r1', 'r2'])
      expect(second?.total).toBe(4)
    })

    it('ignores the result of a part that is no longer active', () => {
      const merged = mergeChatNavResults(['rest'], { unread: part(['stale']), rest: part(['r1']) })
      expect(merged?.docs.map((it) => it._id)).toEqual(['r1'])
    })

    it('drops a removed part from the merged section while the other part stays unchanged', () => {
      const results = { unread: part(['u1']), rest: part(['r1'], 2) }
      expect(mergeChatNavResults(['unread', 'rest'], results)?.total).toBe(3)

      const afterUnreadRemoved = mergeChatNavResults(['rest'], { rest: results.rest })
      expect(afterUnreadRemoved?.docs.map((it) => it._id)).toEqual(['r1'])
      expect(afterUnreadRemoved?.total).toBe(2)
    })
  })
})
