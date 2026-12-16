// SPDX-License-Identifier: EPL-2.0

import core, { fillDefaults } from '@hcengineering/core'
import type { DocData, Hierarchy } from '@hcengineering/core'
import tracker from '@hcengineering/tracker'
import type { Issue, IssueDraft } from '@hcengineering/tracker'
import { isCreateIssueAttributeCleared } from './create-issue-attributes'

/**
 * Preserves custom Issue-class draft values and fills missing defaults, including inherited attributes.
 * Task-type custom fields belong to separate mixins and are outside this Issue payload helper's scope.
 */
export function fillIssueDefaults (hierarchy: Hierarchy, draft: IssueDraft, value: DocData<Issue>): void {
  const draftValues = draft as unknown as Record<string, unknown>
  const values = value as unknown as Record<string, unknown>
  for (const [key, attribute] of hierarchy.getAllAttributes(tracker.class.Issue, core.class.AttachedDoc)) {
    const cleared = isCreateIssueAttributeCleared(draftValues, { _class: tracker.class.Issue, key, mixin: false })
    if (attribute.isCustom === true && !cleared && draftValues[key] !== undefined && values[key] === undefined) {
      values[key] = draftValues[key]
    }
  }
  finalizeIssueDefaults(hierarchy, draft, value)
}

/** Applies final defaults after the pre-create hooks, keeping fields explicitly cleared in the draft absent. */
export function finalizeIssueDefaults (hierarchy: Hierarchy, draft: IssueDraft, value: DocData<Issue>): void {
  fillDefaults(hierarchy, value, tracker.class.Issue)
  const draftValues = draft as unknown as Record<string, unknown>
  const values = value as unknown as Record<string, unknown>
  for (const [key, attribute] of hierarchy.getAllAttributes(tracker.class.Issue, core.class.AttachedDoc)) {
    const cleared = isCreateIssueAttributeCleared(draftValues, { _class: tracker.class.Issue, key, mixin: false })
    if (attribute.isCustom === true && (cleared || (key in draftValues && draftValues[key] === undefined))) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete values[key]
    }
  }
}
