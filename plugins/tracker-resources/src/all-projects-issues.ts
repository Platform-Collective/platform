// SPDX-License-Identifier: EPL-2.0

import { SortingOrder, type Client, type Ref } from '@hcengineering/core'
import type { Issue, Project, ProjectIssueTotals } from '@hcengineering/tracker'
import tracker, {
  maxProjectIssueSummaries,
  projectIssueSummariesOperation,
  trackerOperationDomain
} from '@hcengineering/tracker'

interface ProjectIssueMetrics {
  state: 'exact'
  count: number
  timestamp?: number
}

export type ProjectIssueSummary =
  | ProjectIssueMetrics
  | { state: 'pending' | 'error', timestamp?: number }
  | { state: 'hidden', timestamp?: never }

const MAX_BATCH_REQUESTS = 31
const RELOAD_INTERVAL = 60_000

export function isSummaryReloadDue (visible: boolean, lastRequested: number | undefined, now: number): boolean {
  return visible && (lastRequested === undefined || now - lastRequested >= RELOAD_INTERVAL)
}

async function loadServerSummaries (
  client: Partial<Pick<Client, 'domainRequest'>>,
  projects: Array<Ref<Project>>,
  isCurrent: () => boolean,
  summaries: Map<Ref<Project>, ProjectIssueSummary>
): Promise<Array<Ref<Project>>> {
  if (client.domainRequest === undefined) return projects
  for (let index = 0; index < projects.length && isCurrent(); index += maxProjectIssueSummaries) {
    const batch = projects.slice(index, index + maxProjectIssueSummaries)
    try {
      const response = await client.domainRequest<ProjectIssueTotals[] | null | undefined>(trackerOperationDomain, {
        [projectIssueSummariesOperation]: { params: { projects: batch } }
      })
      if (!isCurrent()) return []
      if (!Array.isArray(response.value)) return projects.slice(index)
      const values = new Map(response.value.map((row) => [row.project, row]))
      for (const id of batch) {
        const row = values.get(id)
        summaries.set(
          id,
          row === undefined ? { state: 'hidden' } : { state: 'exact', count: row.count, timestamp: row.modifiedOn }
        )
      }
    } catch {
      if (!isCurrent()) return []
      for (const id of batch) summaries.set(id, { state: 'error' })
    }
  }
  return []
}

/** Load metrics from the server, or from issue pages when connected to an older server. */
export async function loadProjectIssueSummaries (
  client: Pick<Client, 'findAll'> & Partial<Pick<Client, 'domainRequest'>>,
  projects: Array<Ref<Project>>,
  isCurrent: () => boolean,
  limit = 2000,
  onProgress?: (summaries: Map<Ref<Project>, ProjectIssueSummary>) => void
): Promise<Map<Ref<Project>, ProjectIssueSummary>> {
  const summaries = new Map<Ref<Project>, ProjectIssueSummary>()
  const pending = [await loadServerSummaries(client, projects, isCurrent, summaries)]
  let requests = 0
  for (let batch = pending.pop(); batch !== undefined && isCurrent(); batch = pending.pop()) {
    if (batch.length === 0) continue
    // Let the page update and allow cancellation between rounds of legacy requests.
    if (requests === MAX_BATCH_REQUESTS) {
      onProgress?.(new Map(summaries))
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      if (!isCurrent()) break
      requests = 0
    }
    requests++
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
        // The first row for a project is its latest issue even when its total is still unknown.
        for (const { space, modifiedOn } of issues) {
          if (!summaries.has(space)) summaries.set(space, { state: 'pending', timestamp: modifiedOn })
        }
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
      if (!isCurrent()) break
      for (const id of batch) summaries.set(id, { state: 'error', timestamp: summaries.get(id)?.timestamp })
    }
  }
  return summaries
}
