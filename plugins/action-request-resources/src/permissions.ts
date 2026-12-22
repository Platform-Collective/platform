// SPDX-License-Identifier: EPL-2.0

import { ActionRequestStatus, type ActionRequest } from '@hcengineering/action-request'
import type { Person } from '@hcengineering/contact'
import type { Ref } from '@hcengineering/core'

export interface ActionRequestActions {
  canReply: boolean
  canComplete: boolean
  canReopen: boolean
  canWithdraw: boolean
  canEditDueDate: boolean
}

export function isOpenActionRequest (request: Pick<ActionRequest, 'status'>): boolean {
  return request.status === ActionRequestStatus.Pending || request.status === ActionRequestStatus.Responded
}

export function getActionRequestActions (request: ActionRequest, currentPerson?: Ref<Person>): ActionRequestActions {
  const requester = currentPerson !== undefined && currentPerson === request.requester
  const assignee = currentPerson !== undefined && currentPerson === request.assignee
  const open = isOpenActionRequest(request)
  return {
    canReply: assignee && request.status === ActionRequestStatus.Pending,
    canComplete: requester && open,
    canReopen:
      requester &&
      (request.status === ActionRequestStatus.Completed ||
        (request.status === ActionRequestStatus.Cancelled && request.cancelReason === 'manual')),
    canWithdraw: requester && open,
    canEditDueDate: requester
  }
}
