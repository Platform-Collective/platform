// SPDX-License-Identifier: EPL-2.0

import { reviewIssueImport, type IssueImportCatalog, type IssueImportDraft } from '../issue-import-draft'

const project = { canCreate: true, statuses: ['Ready'], assignees: ['Alex'], labels: ['Setup'] }
const catalog: IssueImportCatalog = {
  projects: new Map([
    ['Demo', project],
    ['Read only', { ...project, canCreate: false }]
  ]),
  priorities: ['High'],
  existing: [{ project: 'Demo', title: 'Set up demo', source: 'fixture', key: 'previous' }]
}

it('reviews duplicates, replay, unknown values and access in the selected destination', () => {
  const draft: IssueImportDraft = {
    source: 'fixture',
    rows: [
      { key: '1', title: ' Set  up demo ', project: 'Demo', selected: true },
      { key: 'previous', title: 'Edited after import', project: 'Demo', selected: true },
      { key: '2', title: 'Forbidden', project: 'Read only', selected: true },
      {
        key: '3',
        title: 'Unknowns',
        project: 'Demo',
        selected: true,
        assignee: 'Somebody',
        priority: 'Top',
        status: 'Pending',
        labels: ['Other'],
        dueDate: '2026-02-29'
      },
      { key: '4', title: '', project: 'Read only', selected: false }
    ]
  }

  expect(reviewIssueImport(draft, catalog).map(({ problems }) => problems)).toEqual([
    ['duplicate'],
    ['reimport'],
    ['access'],
    ['status', 'priority', 'assignee', 'labels', 'dueDate'],
    []
  ])
})

it('blocks cyclic, excluded and cross-project parents', () => {
  const draft: IssueImportDraft = {
    source: 'fixture',
    rows: [
      { key: 'a', title: 'A', project: 'Demo', selected: true, parent: 'b' },
      { key: 'b', title: 'B', project: 'Demo', selected: true, parent: 'a' },
      { key: 'c', title: 'C', project: 'Demo', selected: true, parent: 'd' },
      { key: 'd', title: 'D', project: 'Demo', selected: false },
      { key: 'e', title: 'E', project: 'Read only', selected: true, parent: 'b' }
    ]
  }

  expect(reviewIssueImport(draft, catalog).map(({ problems }) => problems)).toEqual([
    ['parent'],
    ['parent'],
    ['parent'],
    [],
    ['access', 'parent']
  ])
})
