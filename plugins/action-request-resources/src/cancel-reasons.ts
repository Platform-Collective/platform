// SPDX-License-Identifier: EPL-2.0

import actionRequest, { type ActionRequest, type ActionRequestCancelReason } from '@hcengineering/action-request'
import type { IntlString } from '@hcengineering/platform'

export function getCancelReasonLabel (reason?: ActionRequestCancelReason): IntlString | undefined {
  switch (reason) {
    case 'manual':
      return actionRequest.string.CancelReasonManual
    case 'mentionRemoved':
      return actionRequest.string.CancelReasonMentionRemoved
    case 'messageRemoved':
      return actionRequest.string.CancelReasonMessageRemoved
    case 'noAccess':
      return actionRequest.string.CancelReasonNoAccess
    case 'duplicate':
      return actionRequest.string.CancelReasonDuplicate
    default:
      return undefined
  }
}

export function canNavigateToRequestComment (request: Pick<ActionRequest, 'message' | 'cancelReason'>): boolean {
  return request.message !== undefined && request.cancelReason !== 'messageRemoved'
}
