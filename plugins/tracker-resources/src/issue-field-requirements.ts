// SPDX-License-Identifier: EPL-2.0

import { PlatformError, Severity, Status } from '@hcengineering/platform'
import type { Issue, IssueDraft, Project } from '@hcengineering/tracker'
import tracker from './plugin'

interface IssueDraftAssignees extends Pick<IssueDraft, 'assignee'> {
  subIssues: Array<Pick<IssueDraft, 'title' | 'assignee'>>
}

export function isIssueFieldRequired (
  project: Pick<Project, 'issueFieldRequirements'> | undefined,
  field: 'assignee'
): boolean {
  return project?.issueFieldRequirements?.[field] === true
}

export function hasIssueAssignee (assignee: Issue['assignee'] | undefined): boolean {
  return assignee != null && assignee.trim().length > 0
}

export function findUnassignedDraftChild<T extends Pick<IssueDraft, 'title' | 'assignee'>> (
  children: T[]
): T | undefined {
  return children.find((child) => !hasIssueAssignee(child.assignee))
}

export function validateIssueDraftAssignees (
  project: Pick<Project, 'issueFieldRequirements'> | undefined,
  draft: IssueDraftAssignees
): void {
  if (!isIssueFieldRequired(project, 'assignee')) return
  if (!hasIssueAssignee(draft.assignee)) {
    throw new PlatformError(new Status(Severity.ERROR, tracker.string.AssigneeRequired, {}))
  }
  const unassignedChild = findUnassignedDraftChild(draft.subIssues)
  if (unassignedChild !== undefined) {
    throw new PlatformError(
      new Status(Severity.ERROR, tracker.string.AssigneeRequiredForIssue, { issue: unassignedChild.title })
    )
  }
}
