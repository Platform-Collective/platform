// SPDX-License-Identifier: EPL-2.0

import type { Issue, IssueDraft, Project } from '@hcengineering/tracker'
import { validateIssueDraftAssignees } from '../issue-field-requirements'

const assignee = 'employee' as NonNullable<Issue['assignee']>
const requiredProject: Pick<Project, 'issueFieldRequirements'> = { issueFieldRequirements: { assignee: true } }
const legacyProject: Pick<Project, 'issueFieldRequirements'> = {}
const optionalProject: Pick<Project, 'issueFieldRequirements'> = { issueFieldRequirements: { assignee: false } }

type Draft = Pick<IssueDraft, 'assignee'> & {
  subIssues: Array<Pick<IssueDraft, 'title' | 'assignee'>>
}

function validationError (target: Pick<Project, 'issueFieldRequirements'>, draft: Draft): unknown {
  try {
    validateIssueDraftAssignees(target, draft)
  } catch (error) {
    return error
  }
  throw new Error('Expected assignee validation to fail')
}

it('requires an assignee only in a project that explicitly enables the requirement', () => {
  const draft = { assignee: null, subIssues: [] }

  expect(validationError(requiredProject, draft)).toMatchObject({
    status: { code: 'tracker:string:AssigneeRequired' }
  })
  expect(() => {
    validateIssueDraftAssignees(requiredProject, { assignee, subIssues: [] })
  }).not.toThrow()
})

it('rejects an unassigned draft sub-issue when the requirement is enabled', () => {
  const error = validationError(requiredProject, {
    assignee,
    subIssues: [{ title: 'Unassigned child', assignee: null }]
  })

  expect(error).toMatchObject({
    status: { code: 'tracker:string:AssigneeRequiredForIssue', params: { issue: 'Unassigned child' } }
  })
})

it.each([
  ['missing', legacyProject],
  ['false', optionalProject]
])('allows an unassigned issue and template child when the requirement is %s', (_setting, project) => {
  expect(() => {
    validateIssueDraftAssignees(project, {
      assignee: null,
      subIssues: [{ title: 'Unassigned child', assignee: null }]
    })
  }).not.toThrow()
})
