// SPDX-License-Identifier: EPL-2.0

import actionRequest, { ActionRequestStatus, type ActionRequest } from '@hcengineering/action-request'
import type { Timestamp } from '@hcengineering/core'
import type { IntlString } from '@hcengineering/platform'

export interface ActionRequestStatusDetail {
  label: IntlString
  value: Timestamp | null | undefined
}

export function getActionRequestStatusLabel (request: Pick<ActionRequest, 'status' | 'cancelReason'>): IntlString {
  switch (request.status) {
    case ActionRequestStatus.Responded:
      return actionRequest.string.Responded
    case ActionRequestStatus.Completed:
      return actionRequest.string.Completed
    case ActionRequestStatus.Cancelled:
      return request.cancelReason === 'manual' ? actionRequest.string.CancelledManual : actionRequest.string.Cancelled
    default:
      return actionRequest.string.Pending
  }
}

export function getActionRequestStatusDetails (
  request: Pick<ActionRequest, 'status' | 'respondedOn' | 'resolvedOn'>
): ActionRequestStatusDetail[] {
  const details: ActionRequestStatusDetail[] = []
  if (request.respondedOn != null) {
    details.push({ label: actionRequest.string.RespondedOn, value: request.respondedOn })
  }
  if (request.resolvedOn != null) {
    const label =
      request.status === ActionRequestStatus.Completed
        ? actionRequest.string.CompletedOn
        : request.status === ActionRequestStatus.Cancelled
          ? actionRequest.string.CancelledOn
          : actionRequest.string.ResolvedOn
    details.push({ label, value: request.resolvedOn })
  }
  return details
}
