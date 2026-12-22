// SPDX-License-Identifier: EPL-2.0

import { SortingOrder, type AccountUuid } from '@hcengineering/core'
import type { Project } from '@hcengineering/tracker'
import { applyColumnSettings, serializeColumnSettings, type ColumnSetting } from '@hcengineering/view-resources'

import {
  filterProjects,
  groupProjects,
  normalizeProjectColumns,
  projectColumnId,
  projectFilterCounts,
  projectMatchesSearch,
  resizeProjectColumn,
  sortProjects,
  type ProjectColumn
} from '../all-projects'

// Load the production settings functions without initializing the Svelte component exports.
jest.mock('@hcengineering/view-resources', () => jest.requireActual('../../../view-resources/src/column-settings'))

const ME = 'me' as AccountUuid

function project (id: string, values: Partial<Project> = {}): Project {
  const value = {
    _id: id,
    name: id,
    identifier: id.toUpperCase(),
    description: '',
    members: [],
    owners: [],
    private: false,
    archived: false,
    ...values
  }
  return value as unknown as Project
}

const mine = project('mine', { members: [ME] })
const other = project('other')
const favorite = project('favorite', { members: [ME] })
const archived = project('archived', { archived: true, members: [ME] })
const projects = [mine, other, favorite, archived]

describe('all projects filtering', () => {
  it('counts filters and hides archived projects by default', () => {
    expect(projectFilterCounts(projects, ME)).toEqual({ all: 3, mine: 2, 'not-joined': 1, archived: 1 })
    expect(filterProjects(projects, 'all', '', ME)).toEqual([mine, other, favorite])
    expect(filterProjects(projects, 'mine', '', ME)).toEqual([mine, favorite])
    expect(filterProjects(projects, 'not-joined', '', ME)).toEqual([other])
    expect(filterProjects(projects, 'archived', '', ME)).toEqual([archived])
  })

  it('includes owned projects in Mine and uses membership for Not joined', () => {
    const owned = project('owned', { owners: [ME] })
    expect(filterProjects([owned], 'mine', '', ME)).toEqual([owned])
    expect(filterProjects([owned], 'not-joined', '', ME)).toEqual([owned])
  })

  it('searches name, identifier and description without case sensitivity', () => {
    const value = project('Alpha', { identifier: 'XYZ', description: 'Bürogebäude' })
    expect(projectMatchesSearch(value, 'alpha')).toBe(true)
    expect(projectMatchesSearch(value, 'xy')).toBe(true)
    expect(projectMatchesSearch(value, 'BÜRO')).toBe(true)
    expect(projectMatchesSearch(value, 'missing')).toBe(false)
    expect(filterProjects(projects, 'all', 'OTHER', ME)).toEqual([other])
  })
})

describe('all projects sorting and grouping', () => {
  it('sorts strings, numbers, dates, arrays and empty values deterministically', () => {
    expect(sortProjects([other, mine], 'name', SortingOrder.Ascending).map((p) => p._id)).toEqual(['mine', 'other'])
    expect(sortProjects([mine, other], 'name', SortingOrder.Descending).map((p) => p._id)).toEqual(['other', 'mine'])
    expect(sortProjects([other, mine], 'members.length', SortingOrder.Descending).map((p) => p._id)).toEqual([
      'mine',
      'other'
    ])
    expect(
      sortProjects(
        [project('old', { modifiedOn: 10 }), project('new', { modifiedOn: 20 })],
        'modifiedOn',
        SortingOrder.Descending
      ).map((p) => p._id)
    ).toEqual(['new', 'old'])
  })

  it('sorts by counts and activity while keeping unloaded projects last', () => {
    const summaries = new Map([
      [mine._id, { state: 'exact', count: 3, timestamp: 50 } as const],
      [other._id, { state: 'exact', count: 7, timestamp: 20 } as const],
      [archived._id, { state: 'exact', count: 0 } as const]
    ])
    expect(sortProjects(projects, 'totalIssues', SortingOrder.Descending, summaries)).toEqual([
      other,
      mine,
      archived,
      favorite
    ])
    expect(sortProjects(projects, 'lastActivity', SortingOrder.Ascending, summaries)).toEqual([
      archived,
      other,
      mine,
      favorite
    ])
  })

  it('places favorites first and does not duplicate membership groups', () => {
    const grouped = groupProjects([...projects], ME, new Set([favorite._id, other._id]))
    expect(grouped.map((group) => [group.id, group.projects.map((p) => p._id)])).toEqual([
      ['favorites', [other._id, favorite._id]],
      ['mine', [mine._id]],
      ['archived', [archived._id]]
    ])
  })
})

describe('project column preference migration', () => {
  it('upgrades legacy columns once and preserves custom fields and order', () => {
    const defaults = [
      { key: '', displayProps: { key: 'project' } },
      { key: 'members' },
      { key: '', displayProps: { key: 'membership' } }
    ]
    const legacy = [{ key: 'customField' }, { key: '', displayProps: { columnWidth: 250 } }, { key: 'modifiedOn' }]
    const migrated = normalizeProjectColumns(legacy, defaults)
    expect(migrated).toEqual([
      { key: 'customField' },
      { key: '', displayProps: { key: 'project', columnWidth: 250 } },
      { key: 'modifiedOn' }
    ])
    expect(normalizeProjectColumns(migrated, defaults)).toBe(migrated)
  })
})

describe('saving project column settings', () => {
  const projectColumn = { key: '', displayProps: { key: 'project', columnWidth: 0 } }
  const membershipColumn = { key: '', displayProps: { key: 'membership', columnWidth: 120 } }
  const defaults = [projectColumn, 'createdBy', membershipColumn]

  it.each([
    { name: 'current', savedProject: projectColumn },
    { name: 'legacy', savedProject: { key: '' } }
  ])('keeps the $name project column after toggling Created by and reopening settings', ({ savedProject }) => {
    const saved = resizeProjectColumn([membershipColumn, savedProject, 'createdBy'], 'project', 280)
    const open = (config: ProjectColumn[]): ColumnSetting[] =>
      applyColumnSettings(
        defaults.map((value) => ({ type: 'attribute', value, enabled: true })),
        normalizeProjectColumns(config, defaults),
        true,
        projectColumnId
      )

    const settings = open(saved)
    const createdBy = settings.find(({ value }) => value === 'createdBy')
    expect(createdBy).toBeDefined()
    if (createdBy !== undefined) createdBy.enabled = false

    const reloaded = open(JSON.parse(JSON.stringify(serializeColumnSettings(settings))) as ProjectColumn[])
    expect(serializeColumnSettings(reloaded)).toEqual([
      membershipColumn,
      { key: '', displayProps: { key: 'project', columnWidth: 280 } }
    ])
  })
})
