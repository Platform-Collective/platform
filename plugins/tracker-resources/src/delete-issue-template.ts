// SPDX-License-Identifier: EPL-2.0

import type { Doc } from '@hcengineering/core'
import { getResource } from '@hcengineering/platform'
import type { IssueTemplate } from '@hcengineering/tracker'
import view from '@hcengineering/view'

import tracker from './plugin'

export async function deleteIssueTemplate (object: Doc | Doc[] | undefined, event?: Event): Promise<void> {
  if (object === undefined) return
  const templates = (Array.isArray(object) ? object : [object]) as IssueTemplate[]
  const confirmation = templates.some((template) => (template.relations?.length ?? 0) > 0)
    ? tracker.string.TemplateLinkedDeleteEffect
    : tracker.string.TemplateDeleteEffect
  const deleteAction = await getResource(view.actionImpl.Delete)
  await deleteAction(object, event, { confirmation })
}
