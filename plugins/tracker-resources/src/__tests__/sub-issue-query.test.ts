// SPDX-License-Identifier: EPL-2.0

import type { DocumentQuery, Ref } from '@hcengineering/core'
import tracker, { type Issue } from '@hcengineering/tracker'
import { subIssueQuery } from '../utils'

jest.mock('@hcengineering/presentation', () => ({ createQuery: jest.fn(), onClient: jest.fn() }))
jest.mock('@hcengineering/task-resources', () => ({}))
jest.mock('@hcengineering/view-resources', () => ({}))
jest.mock('svelte/store', () => ({ derived: jest.fn(), writable: jest.fn() }))

describe('subIssueQuery', () => {
  const query: DocumentQuery<Issue> = { title: 'Work' }
  const parent = 'parent' as Ref<Issue>

  it('keeps an explicit parent filter when sub-issues are hidden by default', () => {
    const filtered = { ...query, attachedTo: { $in: [parent] } }
    expect(subIssueQuery(false, filtered)).toEqual(filtered)
  })

  it('restricts an unfiltered list to top-level issues when sub-issues are hidden', () => {
    expect(subIssueQuery(false, query)).toEqual({ ...query, attachedTo: tracker.ids.NoParent })
  })

  it('keeps an unfiltered query when sub-issues are shown', () => {
    expect(subIssueQuery(true, query)).toEqual(query)
  })
})
