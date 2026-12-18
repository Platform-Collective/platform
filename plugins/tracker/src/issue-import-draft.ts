// SPDX-License-Identifier: EPL-2.0

/** @public */
export interface IssueImportRow {
  key: string
  title: string
  description?: string
  project: string
  status?: string
  priority?: string
  assignee?: string
  dueDate?: string
  labels?: string[]
  parent?: string
  attachments?: string[]
  selected: boolean
}

/** @public */
export interface IssueImportDraft {
  source: string
  rows: IssueImportRow[]
}

/** @public */
export interface IssueImportProject {
  canCreate: boolean
  statuses: string[]
  assignees: string[]
  labels: string[]
}

/** @public */
export interface IssueImportCatalog {
  projects: ReadonlyMap<string, IssueImportProject>
  priorities: readonly string[]
  existing: readonly { project: string, title: string, source?: string, key?: string }[]
}

/** @public */
export type IssueImportProblem =
  | 'title'
  | 'access'
  | 'status'
  | 'priority'
  | 'assignee'
  | 'labels'
  | 'dueDate'
  | 'parent'
  | 'duplicate'
  | 'reimport'

/** @public */
export interface IssueImportReview {
  row: IssueImportRow
  problems: IssueImportProblem[]
}

function comparableTitle (title: string): string {
  return title.trim().replace(/\s+/g, ' ').toLowerCase()
}

function pair (first: string, second: string): string {
  return JSON.stringify([first, second])
}

function isCalendarDate (value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/**
 * Review selected rows against the caller's destination catalog. The import server must enforce
 * permissions and validate current state when it applies a draft.
 *
 * @public
 */
export function reviewIssueImport (draft: IssueImportDraft, catalog: IssueImportCatalog): IssueImportReview[] {
  const existingTitles = new Set(catalog.existing.map(({ project, title }) => pair(project, comparableTitle(title))))
  const importedKeys = new Set(
    catalog.existing
      .filter(({ source, key }) => source === draft.source && key !== undefined)
      .map(({ project, key }) => pair(project, key ?? ''))
  )
  const selected = new Map<string, IssueImportRow>()
  const repeatedKeys = new Set<string>()
  const titles = new Map<string, number>()
  for (const row of draft.rows) {
    if (!row.selected) continue
    if (selected.has(row.key)) repeatedKeys.add(row.key)
    selected.set(row.key, row)
    const title = pair(row.project, comparableTitle(row.title))
    titles.set(title, (titles.get(title) ?? 0) + 1)
  }

  const parentValidity = new Map<string, boolean>()
  function validParents (row: IssueImportRow): boolean {
    const path = new Set<string>()
    let current = row
    let valid = true
    while (current.parent !== undefined) {
      const cached = parentValidity.get(current.key)
      if (cached !== undefined && !repeatedKeys.has(current.key)) {
        valid = cached
        break
      }
      const parent = selected.get(current.parent)
      if (
        parent === undefined ||
        parent.project !== row.project ||
        parent.key === current.key ||
        path.has(parent.key) ||
        repeatedKeys.has(parent.key)
      ) {
        valid = false
        break
      }
      path.add(current.key)
      current = parent
    }
    if (!repeatedKeys.has(current.key)) parentValidity.set(current.key, valid)
    for (const key of path) {
      if (!repeatedKeys.has(key)) parentValidity.set(key, valid)
    }
    return valid
  }

  return draft.rows.map((row) => {
    const problems: IssueImportProblem[] = []
    if (!row.selected) return { row, problems }
    const project = catalog.projects.get(row.project)
    const title = comparableTitle(row.title)
    if (title === '') problems.push('title')
    if (project?.canCreate !== true) problems.push('access')
    if (row.status && !project?.statuses.includes(row.status)) problems.push('status')
    if (row.priority && !catalog.priorities.includes(row.priority)) problems.push('priority')
    if (row.assignee && !project?.assignees.includes(row.assignee)) problems.push('assignee')
    if (row.labels?.some((label) => !project?.labels.includes(label)) === true) problems.push('labels')
    if (row.dueDate && !isCalendarDate(row.dueDate)) problems.push('dueDate')

    if (!validParents(row)) problems.push('parent')
    if (repeatedKeys.has(row.key) || importedKeys.has(pair(row.project, row.key))) problems.push('reimport')
    const titleKey = pair(row.project, title)
    if (title !== '' && (existingTitles.has(titleKey) || (titles.get(titleKey) ?? 0) > 1)) problems.push('duplicate')
    return { row, problems }
  })
}
