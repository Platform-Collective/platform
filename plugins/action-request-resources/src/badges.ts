// SPDX-License-Identifier: EPL-2.0

import { ActionRequestStatus, type ActionRequest } from '@hcengineering/action-request'
import type { Person } from '@hcengineering/contact'
import type { Ref } from '@hcengineering/core'
import type { Issue } from '@hcengineering/tracker'
import { isOpenActionRequest } from './permissions'

export interface ActionRequestBadges {
  responseRequired: boolean
  waitingForResponse: boolean
}

export function getActionRequestBadges (
  requests: ActionRequest[],
  issue: Ref<Issue>,
  person?: Ref<Person> | null
): ActionRequestBadges {
  const badges = { responseRequired: false, waitingForResponse: false }
  if (person === undefined || person === null) return badges
  for (const request of requests) {
    if (request.attachedTo !== issue || !isOpenActionRequest(request)) continue
    if (request.assignee === person && request.status === ActionRequestStatus.Pending) badges.responseRequired = true
    if (request.requester === person) badges.waitingForResponse = true
  }
  return badges
}
