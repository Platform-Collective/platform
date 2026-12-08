// SPDX-License-Identifier: EPL-2.0

import type { Doc, Ref, Space } from '@hcengineering/core'
import { getChatNavQueries, getChatNavQuery, type ChatNavContext } from './chat-nav-query'

jest.mock(
  '@hcengineering/core',
  () => ({
    __esModule: true,
    default: { space: { Space: 'core-space' } }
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

    it('loads every unread document and limits only the read ones', () => {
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
})
