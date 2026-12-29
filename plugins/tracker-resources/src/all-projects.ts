// SPDX-License-Identifier: EPL-2.0

import { SortingOrder, type AccountUuid, type DocumentQuery, type Ref, type WorkspaceUuid } from '@hcengineering/core'
import type { Project } from '@hcengineering/tracker'
import type { BuildModelKey, ViewOptions } from '@hcengineering/view'
import type { ProjectIssueSummary } from './all-projects-issues'

export type ProjectColumn = string | BuildModelKey

export function projectColumnId (column: ProjectColumn): string {
  return typeof column === 'string'
    ? column === ''
      ? 'project'
      : column
    : (column.displayProps?.key ?? (column.key === '' ? 'project' : column.key))
}

/** Upgrade portable project presenters while preserving column selection and order. */
export function normalizeProjectColumns (config: ProjectColumn[], defaults: ProjectColumn[]): ProjectColumn[] {
  let changed = false
  const normalized = config.map((entry) => {
    const id = projectColumnId(entry)
    const replacement = defaults.find((value) => projectColumnId(value) === id)
    if (replacement === undefined || typeof replacement === 'string') return entry

    const legacyProject =
      id === 'project' &&
      (entry === '' || (typeof entry !== 'string' && entry.key === '' && entry.displayProps?.key === undefined))
    const missingPresenter =
      replacement.presenter !== undefined && (typeof entry === 'string' || entry.presenter === undefined)
    if (!legacyProject && !missingPresenter) return entry

    changed = true
    const savedDisplayProps = typeof entry === 'string' ? undefined : entry.displayProps
    const displayProps = { ...replacement.displayProps, ...savedDisplayProps }
    if (savedDisplayProps?.defaultHidden === undefined) delete displayProps.defaultHidden
    return {
      ...replacement,
      ...(typeof entry === 'string' || legacyProject ? {} : entry),
      displayProps
    }
  })
  return changed ? normalized : config
}

export function serializeProjectColumns (config: ProjectColumn[], defaults: ProjectColumn[]): ProjectColumn[] {
  return config.map((entry) => {
    if (typeof entry === 'string') return entry
    const replacement = defaults.find((value) => projectColumnId(value) === projectColumnId(entry))
    if (replacement === undefined || typeof replacement === 'string' || replacement.presenter === undefined) {
      return entry
    }

    const displayProps = { ...entry.displayProps }
    if (projectColumnId(entry) === 'project') delete displayProps.key
    const portable: BuildModelKey = { key: entry.key }
    if (Object.keys(displayProps).length > 0) portable.displayProps = displayProps
    return portable
  })
}

export type ProjectFilter = 'all' | 'mine' | 'not-joined'
export type ProjectArchiveFilter = 'active' | 'archived' | 'all'
export type ProjectGroup = 'favorites' | 'mine' | 'other' | 'archived'

export interface OwnProjectIds {
  member: Array<Ref<Project>>
  owned: Array<Ref<Project>>
}

export function getOwnProjectQueries (account: AccountUuid): Record<keyof OwnProjectIds, DocumentQuery<Project>> {
  return { member: { members: account }, owned: { owners: account } }
}

/** Database adapters support neither a top-level `$or` nor `$ne` on arrays, so membership is matched by project ids. */
export function getProjectQuery (
  filter: ProjectFilter,
  archiveFilter: ProjectArchiveFilter,
  search: string,
  own: OwnProjectIds = { member: [], owned: [] }
): DocumentQuery<Project> {
  const query: DocumentQuery<Project> = {}
  if (archiveFilter === 'active') query.archived = { $ne: true }
  if (archiveFilter === 'archived') query.archived = true
  if (filter === 'mine') query._id = { $in: Array.from(new Set([...own.member, ...own.owned])) }
  if (filter === 'not-joined') query._id = { $nin: own.member }
  const normalizedSearch = search.trim()
  if (normalizedSearch !== '') query.$search = normalizedSearch
  return query
}

export function getProjectDefaultViewOptions (options: ViewOptions): ViewOptions {
  return { ...options, groupBy: ['#no_category'] }
}

export function hasProjectGrouping (groupBy: string[] | undefined): boolean {
  return groupBy?.some((key) => key !== '#no_category') ?? false
}

const PROJECT_ARCHIVE_FILTER_KEY = 'tracker.allProjects.archiveFilter'

export function getProjectArchiveFilterKey (account: AccountUuid, workspace: WorkspaceUuid): string {
  return `${PROJECT_ARCHIVE_FILTER_KEY}:${account}:${workspace}`
}

export function readProjectArchiveFilter (
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
  account?: AccountUuid,
  workspace?: WorkspaceUuid
): ProjectArchiveFilter {
  try {
    const key =
      account !== undefined && workspace !== undefined
        ? getProjectArchiveFilterKey(account, workspace)
        : PROJECT_ARCHIVE_FILTER_KEY
    const value = (storage ?? window.localStorage).getItem(key)
    return value === 'archived' || value === 'all' ? value : 'active'
  } catch {
    return 'active'
  }
}

export function writeProjectArchiveFilter (
  storage: Pick<Storage, 'getItem' | 'setItem'> | undefined,
  filter: ProjectArchiveFilter,
  account?: AccountUuid,
  workspace?: WorkspaceUuid
): void {
  try {
    const target = storage ?? window.localStorage
    const key =
      account !== undefined && workspace !== undefined
        ? getProjectArchiveFilterKey(account, workspace)
        : PROJECT_ARCHIVE_FILTER_KEY
    target.setItem(key, filter)
  } catch {}
}

export interface ProjectSection {
  id: ProjectGroup
  projects: Project[]
}

function isMyProject (project: Project, account: AccountUuid): boolean {
  return (project.members ?? []).includes(account) || (project.owners ?? []).includes(account)
}

export function getProjectSortKey (key: string): string {
  if (key === 'totalIssues' || key === 'lastActivity') return 'name'
  return key === 'members' || key === 'owners' ? `${key}.length` : key
}

export function sortProjects (
  projects: Project[],
  key: string,
  order: SortingOrder,
  summaries: ReadonlyMap<Ref<Project>, ProjectIssueSummary>
): Project[] {
  if (key !== 'totalIssues' && key !== 'lastActivity') return projects
  const metric = (project: Project): number | undefined => {
    const summary = summaries.get(project._id)
    if (key === 'totalIssues') return summary?.state === 'exact' ? summary.count : undefined
    return summary?.timestamp ?? (summary?.state === 'exact' ? 0 : undefined)
  }
  return [...projects].sort((left, right) => {
    const a = metric(left)
    const b = metric(right)
    if (a === undefined || b === undefined) {
      if (a === undefined && b !== undefined) return 1
      if (b === undefined && a !== undefined) return -1
    } else if (a !== b) {
      return (a - b) * (order === SortingOrder.Descending ? -1 : 1)
    }
    return left.name.localeCompare(right.name)
  })
}

const REQUIRED_SORT_KEYS = ['name', 'identifier', 'members', 'owners', 'createdOn', 'modifiedOn']

export function isOptionalProjectSortKey (key: string): boolean {
  return !REQUIRED_SORT_KEYS.includes(key.replace(/\.length$/, ''))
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
