// SPDX-License-Identifier: EPL-2.0

import activity, { type ActivityMessage } from '@hcengineering/activity'
import chunter from '@hcengineering/chunter'
import type { Ref } from '@hcengineering/core'
import { getResource } from '@hcengineering/platform'
import { getClient } from '@hcengineering/presentation'
import { trackerId, type Issue } from '@hcengineering/tracker'
import { getCurrentResolvedLocation, navigate } from '@hcengineering/ui'

export async function navigateToRequestComment (issue: Issue, messageId: Ref<ActivityMessage>): Promise<void> {
  const loc = getCurrentResolvedLocation()
  loc.path[2] = trackerId
  loc.path[3] = issue.identifier
  loc.path.length = 4
  loc.fragment = undefined
  loc.query = { message: messageId }
  navigate(loc)
}

export async function replyToRequestComment (issue: Issue, messageId: Ref<ActivityMessage>): Promise<void> {
  const message = await getClient().findOne(activity.class.ActivityMessage, { _id: messageId })
  if (message === undefined) return
  await navigateToRequestComment(issue, messageId)
  const openThread = await getResource(chunter.function.OpenThreadInSidebar)
  await openThread(messageId, message, issue)
}
