// SPDX-License-Identifier: EPL-2.0

import { type SortingRules, SortingOrder } from '@hcengineering/core'
import { buildCustomSortBranches } from '../custom-sort'

describe('Mongo custom sorting', () => {
  it('uses the $nin values in a negated aggregation $in expression', () => {
    const rules: SortingRules<string> = {
      order: SortingOrder.Ascending,
      cases: [{ query: { $nin: ['archived', 'deleted'] }, index: 0 }]
    }

    expect(buildCustomSortBranches(rules, 'status')).toEqual([
      { case: { $not: [{ $in: [{ $ifNull: ['$status', null] }, ['archived', 'deleted']] }] }, then: 0 }
    ])
  })

  it('treats a missing value like null in exclusion rules', () => {
    const rules: SortingRules<string | null> = {
      order: SortingOrder.Descending,
      cases: [
        { query: { $nin: [null, 'archived'] }, index: 0 },
        { query: { $ne: null }, index: 1 }
      ]
    }
    const field = { $ifNull: ['$status', null] }

    expect(buildCustomSortBranches(rules, 'status')).toEqual([
      { case: { $not: [{ $in: [field, [null, 'archived']] }] }, then: 0 },
      { case: { $ne: [field, null] }, then: 1 }
    ])
  })

  it('treats a missing value like null in inclusion rules', () => {
    const rules: SortingRules<string | null> = {
      order: SortingOrder.Ascending,
      cases: [{ query: { $in: [null] }, index: 0 }]
    }
    const field = { $ifNull: ['$status', null] }

    expect(buildCustomSortBranches(rules, 'status')).toEqual([{ case: { $in: [field, [null]] }, then: 0 }])
  })

  it('builds aggregation expressions for inclusion and null or missing values', () => {
    const rules: SortingRules<string> = {
      order: SortingOrder.Ascending,
      cases: [
        { query: { $in: ['open', 'active'] }, index: 0 },
        { query: null, index: 1 }
      ]
    }

    expect(buildCustomSortBranches(rules, 'status')).toEqual([
      { case: { $in: [{ $ifNull: ['$status', null] }, ['open', 'active']] }, then: 0 },
      {
        case: { $or: [{ $eq: ['$status', null] }, { $eq: [{ $type: '$status' }, 'missing'] }] },
        then: 1
      }
    ])
  })
})
