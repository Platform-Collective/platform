// SPDX-License-Identifier: EPL-2.0

import type { Doc } from '../classes'
import { hasUnrestrictedId, normalizeIdQuery } from '../id-query'
import type { DocumentQuery } from '../storage'

const byId = (id: unknown): DocumentQuery<Doc> => ({ _id: id }) as unknown as DocumentQuery<Doc>

describe('normalizeIdQuery', () => {
  it.each([
    ['undefined', undefined],
    ['{}', {}],
    ['{ $in: undefined }', { $in: undefined }]
  ])('passes _id: %s on unchanged and marks it as unrestricted', (_label, id) => {
    const query = byId(id)
    const result = normalizeIdQuery(query)
    expect(result).toEqual({ query, empty: false, unrestricted: true })
    expect(result.query).toBe(query)
    expect(hasUnrestrictedId(query)).toBe(true)
  })

  it.each([
    ['null', null],
    ['{ $in: [] }', { $in: [] }],
    ['{ $in: [null] }', { $in: [null] }]
  ])('treats _id: %s as matching nothing', (_label, id) => {
    expect(normalizeIdQuery(byId(id))).toMatchObject({ empty: true, unrestricted: false })
    expect(hasUnrestrictedId(byId(id))).toBe(false)
  })

  it('keeps the exclusion next to an undefined inclusion', () => {
    expect(normalizeIdQuery(byId({ $in: undefined, $nin: ['a'] }))).toEqual({
      query: { _id: { $nin: ['a'] } },
      empty: false,
      unrestricted: false
    })
  })

  it('leaves a query without an ID constraint alone', () => {
    expect(normalizeIdQuery({})).toEqual({ query: {}, empty: false, unrestricted: false })
  })
})
