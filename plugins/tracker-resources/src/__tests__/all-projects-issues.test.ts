// SPDX-License-Identifier: EPL-2.0

import { SortingOrder, type Client, type DocumentQuery, type FindOptions, type Ref } from '@hcengineering/core'
import type { Issue, Project } from '@hcengineering/tracker'
import { loadProjectIssueSummaries } from '../all-projects-issues'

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

it('stops splitting oversized results at the request budget and marks unresolved projects', async () => {
  const ids = Array.from({ length: 64 }, (_, index) => String(index) as Ref<Project>)
  const findAll = jest.fn().mockResolvedValue(Object.assign([issue(ids[0], 50)], { total: 3 }))
  const client = { findAll } as unknown as Pick<Client, 'findAll'>
  const result = await loadProjectIssueSummaries(client, ids, () => true, 1)

  expect(findAll).toHaveBeenCalledTimes(31)
  expect(result.size).toBe(ids.length)
  expect(result.get(ids[0])).toEqual({ state: 'exact', count: 3, timestamp: 50 })
  expect(result.get(ids[ids.length - 1])).toEqual({ state: 'limited' })
})
