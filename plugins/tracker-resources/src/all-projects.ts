// SPDX-License-Identifier: EPL-2.0

import { getObjectValue, SortingOrder, type AccountUuid, type Ref } from '@hcengineering/core'
import type { Project } from '@hcengineering/tracker'
import type { BuildModelKey } from '@hcengineering/view'
import type { ProjectIssueSummary } from './all-projects-issues'

export type ProjectColumn = string | BuildModelKey

export function projectColumnId (column: ProjectColumn): string {
  return typeof column === 'string'
    ? column === ''
      ? 'project'
      : column
    : (column.displayProps?.key ?? (column.key === '' ? 'project' : column.key))
}

/** Upgrade the legacy project presenter while preserving column selection and order. */
export function normalizeProjectColumns (config: ProjectColumn[], defaults: ProjectColumn[]): ProjectColumn[] {
  const projectColumn = defaults.find((entry) => projectColumnId(entry) === 'project')
  const membersColumn = defaults.find((entry) => projectColumnId(entry) === 'members')
  if (projectColumn === undefined || typeof projectColumn === 'string') return config

  const legacy = config.find(
    (entry) => entry === '' || (typeof entry !== 'string' && entry.key === '' && entry.displayProps?.key === undefined)
  )
  if (legacy === undefined) return config
  return config.map((entry) => {
    if (entry === legacy) {
      return {
        ...projectColumn,
        displayProps: {
          ...projectColumn.displayProps,
          ...(typeof entry === 'string' ? undefined : entry.displayProps)
        }
      }
    }
    return entry === 'members' && membersColumn !== undefined ? membersColumn : entry
  })
}

export function resizeProjectColumn (config: ProjectColumn[], id: string, width: number): ProjectColumn[] {
  return config.map((entry) => {
    if (projectColumnId(entry) !== id) return entry
    const value: BuildModelKey = typeof entry === 'string' ? { key: entry } : entry
    return { ...value, displayProps: { ...value.displayProps, columnWidth: Math.max(80, Math.round(width)) } }
  })
}

export type ProjectFilter = 'all' | 'mine' | 'not-joined' | 'archived'
export type ProjectGroup = 'favorites' | 'mine' | 'other' | 'archived'

export interface ProjectFilterCounts extends Record<ProjectFilter, number> {}

export interface ProjectSection {
  id: ProjectGroup
  projects: Project[]
}

function isProjectMember (project: Project, account: AccountUuid): boolean {
  return (project.members ?? []).includes(account)
}

function isMyProject (project: Project, account: AccountUuid): boolean {
  return isProjectMember(project, account) || (project.owners ?? []).includes(account)
}

export function projectFilterCounts (projects: Project[], account: AccountUuid): ProjectFilterCounts {
  return {
    all: projects.filter((project) => !project.archived).length,
    mine: projects.filter((project) => !project.archived && isMyProject(project, account)).length,
    'not-joined': projects.filter((project) => !project.archived && !isProjectMember(project, account)).length,
    archived: projects.filter((project) => project.archived).length
  }
}

export function projectMatchesSearch (project: Project, search: string): boolean {
  const query = search.normalize('NFKC').toLocaleLowerCase().trim()
  if (query === '') return true
  return [project.name, project.identifier, project.description].some((value) =>
    (value ?? '').normalize('NFKC').toLocaleLowerCase().includes(query)
  )
}

export function filterProjects (
  projects: Project[],
  filter: ProjectFilter,
  search: string,
  account: AccountUuid
): Project[] {
  return projects.filter((project) => {
    if (filter === 'archived' ? !project.archived : project.archived) return false
    if (filter === 'mine' && !isMyProject(project, account)) return false
    if (filter === 'not-joined' && isProjectMember(project, account)) return false
    return projectMatchesSearch(project, search)
  })
}

function compareValues (left: unknown, right: unknown): number {
  if (left == null && right == null) return 0
  if (left == null) return 1
  if (right == null) return -1
  if (typeof left === 'number' && typeof right === 'number') return left - right
  if (typeof left === 'boolean' && typeof right === 'boolean') return Number(left) - Number(right)
  if (Array.isArray(left) && Array.isArray(right)) return left.length - right.length
  if (typeof left === 'object' && left !== null && 'name' in left) {
    left = (left as { name?: unknown }).name
  }
  if (typeof right === 'object' && right !== null && 'name' in right) {
    right = (right as { name?: unknown }).name
  }
  return String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: 'base' })
}

export function sortProjects (
  projects: Project[],
  key: string,
  order: SortingOrder,
  summaries?: ReadonlyMap<Ref<Project>, ProjectIssueSummary>
): Project[] {
  const direction = order === SortingOrder.Descending ? -1 : 1
  const valueKey = key.endsWith('.length') ? key.slice(0, -7) : key
  if (key === 'totalIssues' || key === 'lastActivity') {
    function metric (project: Project): number | undefined {
      const summary = summaries?.get(project._id)
      if (key === 'totalIssues') return summary?.state === 'exact' ? summary.count : undefined
      return summary?.timestamp ?? (summary?.state === 'exact' ? 0 : undefined)
    }
    return [...projects].sort((left, right) => {
      const a = metric(left)
      const b = metric(right)
      const comparison = compareValues(a, b)
      return (
        (a === undefined || b === undefined ? comparison : direction * comparison) ||
        left.name.localeCompare(right.name)
      )
    })
  }
  return [...projects].sort((left, right) => {
    const a = getObjectValue(valueKey, left)
    const b = getObjectValue(valueKey, right)
    return direction * compareValues(a, b) || left.name.localeCompare(right.name)
  })
}

export function groupProjects (
  projects: Project[],
  account: AccountUuid,
  favorites: Set<Ref<Project>>
): ProjectSection[] {
  const groups: Record<ProjectGroup, Project[]> = { favorites: [], mine: [], other: [], archived: [] }
  for (const project of projects) {
    const group: ProjectGroup = project.archived
      ? 'archived'
      : favorites.has(project._id)
        ? 'favorites'
        : isMyProject(project, account)
          ? 'mine'
          : 'other'
    groups[group].push(project)
  }
  return (['favorites', 'mine', 'other', 'archived'] as ProjectGroup[])
    .map((id) => ({ id, projects: groups[id] }))
    .filter((section) => section.projects.length > 0)
}
