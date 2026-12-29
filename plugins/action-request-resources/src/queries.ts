// SPDX-License-Identifier: EPL-2.0

import { ActionRequestStatus, type ActionRequest } from '@hcengineering/action-request'
import type { Person } from '@hcengineering/contact'
import type { DocumentQuery, Ref } from '@hcengineering/core'
import { isOpenActionRequest } from './permissions'

export type ActionRequestNavigatorMode = 'to-me' | 'from-me'

export function buildMyOpenActionRequestsQueries (person: Ref<Person>): Array<DocumentQuery<ActionRequest>> {
  const status = { $in: [ActionRequestStatus.Pending, ActionRequestStatus.Responded] }
  return [
    { status, assignee: person },
    { status, requester: person }
  ]
}

export function mergeMyOpenActionRequests (branches: ActionRequest[][]): ActionRequest[] {
  const requests = new Map<Ref<ActionRequest>, ActionRequest>()
  for (const branch of branches) {
    for (const request of branch) requests.set(request._id, request)
  }
  return Array.from(requests.values())
}

export function buildNavigatorQuery (
  mode: ActionRequestNavigatorMode,
  person: Ref<Person>
): DocumentQuery<ActionRequest> {
  return mode === 'to-me'
    ? { assignee: person, status: ActionRequestStatus.Pending }
    : {
        requester: person,
        status: { $in: [ActionRequestStatus.Pending, ActionRequestStatus.Responded] }
      }
}

export function matchesNavigatorRequest (
  request: ActionRequest,
  mode: ActionRequestNavigatorMode,
  person: Ref<Person>
): boolean {
  return mode === 'to-me'
    ? request.assignee === person && request.status === ActionRequestStatus.Pending
    : request.requester === person && isOpenActionRequest(request)
}
