// SPDX-License-Identifier: EPL-2.0

import type { IdMap, Ref, Status } from '@hcengineering/core'
import task from '@hcengineering/task'
import type { Issue } from '@hcengineering/tracker'
import { countCompletedSubIssues } from '../sub-issue-progress'

// Statuses by id, reduced to the category that the count reads.
const statuses = new Map([
  ['done', { category: task.statusCategory.Won }],
  ['canceled', { category: task.statusCategory.Lost }],
  ['active', { category: task.statusCategory.Active }],
  ['unsorted', { category: undefined }]
]) as unknown as IdMap<Status>

function subIssues (...names: string[]): Array<Pick<Issue, 'status'>> {
  return names.map((id) => ({ status: id as Ref<Status> }))
}

describe('countCompletedSubIssues', () => {
  it('counts no sub-issue when there are none', () => {
    expect(countCompletedSubIssues([], statuses)).toBe(0)
  })

  it('counts done and canceled sub-issues', () => {
    expect(countCompletedSubIssues(subIssues('done', 'canceled', 'active'), statuses)).toBe(2)
  })

  it('does not count a status without a completed category', () => {
    expect(countCompletedSubIssues(subIssues('active', 'unsorted', 'removed'), statuses)).toBe(0)
  })
})
