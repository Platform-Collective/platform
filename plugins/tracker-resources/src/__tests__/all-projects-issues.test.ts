// SPDX-License-Identifier: EPL-2.0

import { SortingOrder, type Client, type DocumentQuery, type FindOptions, type Ref } from '@hcengineering/core'
import type { Issue, Project } from '@hcengineering/tracker'
import { sortProjects } from '../all-projects'
import { loadProjectIssueSummaries, type ProjectIssueSummary } from '../all-projects-issues'

const populated = 'populated' as Ref<Project>
const empty = 'empty' as Ref<Project>
const archived = 'archived' as Ref<Project>
const projects = [populated, empty, archived]

function issue (space: Ref<Project>, modifiedOn: number): Pick<Issue, 'space' | 'modifiedOn'> {
  return { space, modifiedOn }
}

it('counts and finds recent activity for each project when the batch is truncated', async () => {
  const issues = [issue(populated, 50), issue(populated, 40), issue(populated, 30), issue(archived, 20)]
  const findAll = jest.fn(async (_class: unknown, query: DocumentQuery<Issue>, options: FindOptions<Issue>) => {
    const space = query.space
    const matching = issues.filter((issue) => typeof space === 'object' && space.$in?.includes(issue.space))
    return Object.assign(matching.slice(0, options.limit), { total: matching.length })
  })
  const client = { findAll } as unknown as Pick<Client, 'findAll'>
  const result = await loadProjectIssueSummaries(client, projects, () => true, 2)

  expect(result).toEqual(
    new Map([
      [populated, { state: 'exact', count: 3, timestamp: 50 }],
      [empty, { state: 'exact', count: 0 }],
      [archived, { state: 'exact', count: 1, timestamp: 20 }]
    ])
  )
  expect(findAll).toHaveBeenNthCalledWith(
    1,
    'tracker:class:Issue',
    { space: { $in: projects } },
    {
      projection: { space: 1, modifiedOn: 1 },
      sort: { modifiedOn: SortingOrder.Descending },
      limit: 2,
      total: true,
      showArchived: true
    }
  )
  expect(findAll).toHaveBeenCalledWith(
    'tracker:class:Issue',
    { space: { $in: [populated] } },
    expect.objectContaining({ limit: 1 })
  )
})

it('preserves query failures as unknown counts and skips work for superseded requests', async () => {
  const findAll = jest.fn().mockRejectedValue(new Error('Unavailable'))
  const client = { findAll } as unknown as Pick<Client, 'findAll'>
  expect(await loadProjectIssueSummaries(client, projects, () => false)).toEqual(new Map())
  expect(findAll).not.toHaveBeenCalled()
  expect(await loadProjectIssueSummaries(client, [empty], () => true)).toEqual(new Map([[empty, { state: 'error' }]]))
})

function skewedProjects (): { rows: Project[], findAll: jest.Mock, client: Pick<Client, 'findAll'> } {
  const rows = Array.from({ length: 32 }, (_, index) => {
    const name = String(index).padStart(2, '0')
    const row = { _id: name, name }
    return row as unknown as Project
  })
  const issues = [
    issue(rows[31]._id, 100),
    ...rows.slice(0, 16).flatMap((project) => Array.from({ length: 1001 }, () => issue(project._id, 50)))
  ]
  const findAll = jest.fn(async (_class: unknown, query: DocumentQuery<Issue>, options: FindOptions<Issue>) => {
    const space = query.space
    const matching = issues.filter((issue) => typeof space === 'object' && space.$in?.includes(issue.space))
    return Object.assign(matching.slice(0, options.limit), { total: matching.length })
  })
  return { rows, findAll, client: { findAll } as unknown as Pick<Client, 'findAll'> }
}

const loadWithProgress: (
  client: Pick<Client, 'findAll'>,
  ids: Array<Ref<Project>>,
  isCurrent: () => boolean,
  limit: number,
  onProgress: (summaries: Map<Ref<Project>, ProjectIssueSummary>) => void
) => Promise<Map<Ref<Project>, ProjectIssueSummary>> = loadProjectIssueSummaries

it('sorts the newest project first and finishes exact totals for all 32 projects', async () => {
  const { rows, findAll, client } = skewedProjects()
  const snapshots: Array<Map<Ref<Project>, ProjectIssueSummary>> = []
  const result = await loadWithProgress(
    client,
    rows.map((row) => row._id),
    () => true,
    2000,
    (summary) => {
      expect(findAll).toHaveBeenCalledTimes(31)
      snapshots.push(summary)
    }
  )

  expect(sortProjects(rows, 'lastActivity', SortingOrder.Descending, result)[0]).toBe(rows[31])
  expect(snapshots).toHaveLength(1)
  expect(sortProjects(rows, 'lastActivity', SortingOrder.Descending, snapshots[0])[0]).toBe(rows[31])
  expect(sortProjects(rows, 'totalIssues', SortingOrder.Descending, snapshots[0])[0]).toBe(rows[0])
  expect(result.get(rows[31]._id)).toEqual({ state: 'exact', count: 1, timestamp: 100 })
  expect(rows.slice(16, 31).map((row) => result.get(row._id))).toEqual(
    Array.from({ length: 15 }, () => ({ state: 'exact', count: 0 }))
  )
})

it('stops pending batches when the visible project generation changes between rounds', async () => {
  const { rows, findAll, client } = skewedProjects()
  let current = true
  const onProgress = jest.fn(() => {
    setTimeout(() => {
      current = false
    }, 0)
  })
  await loadWithProgress(
    client,
    rows.map((row) => row._id),
    () => current,
    2000,
    onProgress
  )
  expect(onProgress).toHaveBeenCalledTimes(1)
  expect(findAll).toHaveBeenCalledTimes(31)
  expect(current).toBe(false)
})
