// SPDX-License-Identifier: EPL-2.0

import { SortingOrder, type Client, type Ref } from '@hcengineering/core'
import type { Issue, Project } from '@hcengineering/tracker'
import tracker from '@hcengineering/tracker'

interface ProjectIssueMetrics {
  state: 'exact'
  count: number
  timestamp?: number
}

export type ProjectIssueSummary = ProjectIssueMetrics | { state: 'hidden' | 'error' }

/** Load total counts and latest issue activity in the same projected query. */
export async function loadProjectIssueSummaries (
  client: Pick<Client, 'findAll'>,
  projects: Array<Ref<Project>>,
  isCurrent: () => boolean,
  limit = 5000
): Promise<Map<Ref<Project>, ProjectIssueSummary>> {
  const summaries = new Map<Ref<Project>, ProjectIssueSummary>()
  const pending = [projects]
  for (let batch = pending.pop(); batch !== undefined && isCurrent(); batch = pending.pop()) {
    if (batch.length === 0) continue
    const [project] = batch
    try {
      const issues = await client.findAll<Issue>(
        tracker.class.Issue,
        { space: { $in: batch } },
        {
          projection: { space: 1, modifiedOn: 1 },
          sort: { modifiedOn: SortingOrder.Descending },
          limit: batch.length === 1 ? 1 : limit,
          total: true,
          showArchived: true
        }
      )
      if (!isCurrent()) break
      if (batch.length === 1) {
        summaries.set(project, { state: 'exact', count: issues.total, timestamp: issues[0]?.modifiedOn })
      } else if (issues.total > issues.length) {
        const middle = Math.floor(batch.length / 2)
        pending.push(batch.slice(middle), batch.slice(0, middle))
      } else {
        const counts = new Map<Ref<Project>, ProjectIssueMetrics>()
        for (const { space, modifiedOn } of issues) {
          const summary = counts.get(space)
          if (summary === undefined) counts.set(space, { state: 'exact', count: 1, timestamp: modifiedOn })
          else summary.count++
        }
        for (const id of batch) summaries.set(id, counts.get(id) ?? { state: 'exact', count: 0 })
      }
    } catch {
      for (const id of batch) summaries.set(id, { state: 'error' })
    }
  }
  return summaries
}
