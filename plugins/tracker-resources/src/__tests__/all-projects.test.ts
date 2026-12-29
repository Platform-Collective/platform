// SPDX-License-Identifier: EPL-2.0

import { SortingOrder, type AccountUuid, type WorkspaceUuid } from '@hcengineering/core'
import type { Project } from '@hcengineering/tracker'
import type { AnyComponent } from '@hcengineering/ui'
import {
  applyColumnSettings,
  resizeColumn,
  serializeColumnSettings,
  type ColumnSetting
} from '@hcengineering/view-resources'

import {
  getProjectArchiveFilterKey,
  getProjectDefaultViewOptions,
  getProjectQuery,
  groupProjects,
  hasProjectGrouping,
  normalizeProjectColumns,
  projectColumnId,
  readProjectArchiveFilter,
  serializeProjectColumns,
  writeProjectArchiveFilter,
  type ProjectColumn
} from '../all-projects'

// Load the production settings functions without initializing the Svelte component exports.
jest.mock('@hcengineering/view-resources', () => jest.requireActual('../../../view-resources/src/column-settings'))

const ME = 'me' as AccountUuid
const anyComponent = (value: string): AnyComponent => value as AnyComponent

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
  it('applies membership and archive predicates to the server query', () => {
    const own = { member: [mine._id, favorite._id], owned: [other._id, mine._id] }
    expect(getProjectQuery('mine', 'archived', '', own)).toEqual({
      archived: true,
      _id: { $in: ['mine', 'favorite', 'other'] }
    })
    expect(getProjectQuery('not-joined', 'all', '', own)).toEqual({ _id: { $nin: ['mine', 'favorite'] } })
  })
})

describe('project archive filter persistence', () => {
  function storage (): Pick<Storage, 'getItem' | 'setItem'> {
    const values = new Map<string, string>()
    return {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => {
        values.set(key, value)
      }
    }
  }

  it('restores a valid selection through a new storage reader', () => {
    const value = storage()
    expect(readProjectArchiveFilter(value)).toBe('active')
    writeProjectArchiveFilter(value, 'archived')
    expect(readProjectArchiveFilter(value)).toBe('archived')
    writeProjectArchiveFilter(value, 'all')
    expect(readProjectArchiveFilter(value)).toBe('all')
  })

  it('uses active projects for missing and invalid values', () => {
    expect(readProjectArchiveFilter(storage())).toBe('active')
    expect(readProjectArchiveFilter({ getItem: () => 'invalid', setItem: () => {} })).toBe('active')
  })

  it('keeps the active default when storage is unavailable', () => {
    const value = {
      getItem: () => {
        throw new Error('Storage unavailable')
      },
      setItem: () => {
        throw new Error('Storage unavailable')
      }
    }
    expect(readProjectArchiveFilter(value)).toBe('active')
    expect(() => {
      writeProjectArchiveFilter(value, 'archived')
    }).not.toThrow()
  })

  it('separates archive selections by account and workspace', () => {
    const first = getProjectArchiveFilterKey(ME, 'workspace-1' as WorkspaceUuid)
    const otherWorkspace = getProjectArchiveFilterKey(ME, 'workspace-2' as WorkspaceUuid)
    const otherAccount = getProjectArchiveFilterKey('other' as AccountUuid, 'workspace-1' as WorkspaceUuid)
    expect(new Set([first, otherWorkspace, otherAccount]).size).toBe(3)
  })
})

describe('all projects view grouping', () => {
  it('keeps no grouping as the default while preserving the default order', () => {
    expect(getProjectDefaultViewOptions({ groupBy: ['createdBy'], orderBy: ['name', SortingOrder.Ascending] })).toEqual(
      { groupBy: ['#no_category'], orderBy: ['name', SortingOrder.Ascending] }
    )
  })

  it('distinguishes an explicit person group from the no-grouping placeholder', () => {
    expect(hasProjectGrouping(['#no_category'])).toBe(false)
    expect(hasProjectGrouping(['createdBy'])).toBe(true)
    expect(hasProjectGrouping(['modifiedBy', '#no_category'])).toBe(true)
  })
})

describe('all projects grouping', () => {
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

  it('replaces the presenter of the previous default project column', () => {
    const defaults: ProjectColumn[] = [
      { key: '', presenter: anyComponent('new-presenter'), sortingKey: 'name', displayProps: { key: 'project' } }
    ]
    const saved: ProjectColumn[] = [
      {
        key: '',
        presenter: anyComponent('old-presenter'),
        props: { openIssues: true },
        displayProps: { columnWidth: 250 }
      }
    ]
    expect(normalizeProjectColumns(saved, defaults)).toStrictEqual([
      {
        key: '',
        presenter: anyComponent('new-presenter'),
        sortingKey: 'name',
        displayProps: { key: 'project', columnWidth: 250 }
      }
    ])
  })

  it.each(['totalIssues', 'lastActivity'])('keeps an enabled %s column visible when restoring its presenter', (key) => {
    const presenter = anyComponent(key + '-presenter')
    const defaults: ProjectColumn[] = [{ key: '', presenter, displayProps: { key, defaultHidden: true } }]
    const enabled: ProjectColumn[] = [{ key: '', presenter, displayProps: { key, columnWidth: 160 } }]
    const saved = serializeProjectColumns(enabled, defaults)

    expect(normalizeProjectColumns(saved, defaults)).toEqual(enabled)
    expect(normalizeProjectColumns(defaults, defaults)).toBe(defaults)
  })

  it('serializes custom presenters portably and restores them in memory', () => {
    const defaults: ProjectColumn[] = [
      { key: '', presenter: anyComponent('project-presenter'), displayProps: { key: 'project', columnWidth: 0 } },
      { key: 'members', presenter: anyComponent('members-presenter'), displayProps: { columnWidth: 144 } },
      { key: 'owners', presenter: anyComponent('owners-presenter'), displayProps: { columnWidth: 200 } },
      {
        key: '',
        presenter: anyComponent('membership-presenter'),
        displayProps: { key: 'membership', columnWidth: 120 }
      }
    ]
    const current: ProjectColumn[] = [
      { key: 'createdBy', displayProps: { columnWidth: 176 } },
      { key: '', presenter: anyComponent('project-presenter'), displayProps: { key: 'project', columnWidth: 280 } },
      { key: 'members', presenter: anyComponent('members-presenter'), displayProps: { columnWidth: 160 } },
      { key: 'owners', presenter: anyComponent('owners-presenter'), displayProps: { columnWidth: 220 } },
      {
        key: '',
        presenter: anyComponent('membership-presenter'),
        displayProps: { key: 'membership', columnWidth: 140 }
      }
    ]

    const portable = serializeProjectColumns(current, defaults)
    expect(portable).toEqual([
      { key: 'createdBy', displayProps: { columnWidth: 176 } },
      { key: '', displayProps: { columnWidth: 280 } },
      { key: 'members', displayProps: { columnWidth: 160 } },
      { key: 'owners', displayProps: { columnWidth: 220 } },
      { key: '', displayProps: { key: 'membership', columnWidth: 140 } }
    ])
    expect(portable.every((entry) => typeof entry === 'string' || entry.presenter === undefined)).toBe(true)

    const reopened = normalizeProjectColumns(portable, defaults)
    expect(reopened).toEqual(current)
    expect(normalizeProjectColumns(reopened, defaults)).toBe(reopened)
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
    const saved = resizeColumn([membershipColumn, savedProject, 'createdBy'], 'project', 280, projectColumnId)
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
