// SPDX-License-Identifier: EPL-2.0

import type { IdMap, Status } from '@hcengineering/core'
import task from '@hcengineering/task'
import type { Issue } from '@hcengineering/tracker'

/**
 * Count the sub-issues with a status in the won or the lost category. A canceled sub-issue counts
 * as well, so it does not hold the progress back. The category is read from the status itself and
 * not from the states of a project type, so that every presenter derives the same count from the
 * same sub-issues.
 */
export function countCompletedSubIssues (
  subIssues: ReadonlyArray<Pick<Issue, 'status'>>,
  statuses: IdMap<Status>
): number {
  return subIssues.filter(({ status }) => isCompleted(statuses.get(status))).length
}

function isCompleted (status: Status | undefined): boolean {
  return status?.category === task.statusCategory.Won || status?.category === task.statusCategory.Lost
}
