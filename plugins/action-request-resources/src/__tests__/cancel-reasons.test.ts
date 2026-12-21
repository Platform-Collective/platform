// SPDX-License-Identifier: EPL-2.0

import actionRequest from '@hcengineering/action-request'
import { canNavigateToRequestComment, getCancelReasonLabel } from '../cancel-reasons'

describe('closed action request details', () => {
  it('maps every cancellation reason to a localized label', () => {
    expect(getCancelReasonLabel('manual')).toBe(actionRequest.string.CancelReasonManual)
    expect(getCancelReasonLabel('mentionRemoved')).toBe(actionRequest.string.CancelReasonMentionRemoved)
    expect(getCancelReasonLabel('messageRemoved')).toBe(actionRequest.string.CancelReasonMessageRemoved)
    expect(getCancelReasonLabel('noAccess')).toBe(actionRequest.string.CancelReasonNoAccess)
    expect(getCancelReasonLabel('duplicate')).toBe(actionRequest.string.CancelReasonDuplicate)
    expect(getCancelReasonLabel(undefined)).toBeUndefined()
  })

  it('hides comment navigation only when the source comment was deleted', () => {
    expect(canNavigateToRequestComment({ message: 'message' as never })).toBe(true)
    expect(canNavigateToRequestComment({ message: 'message' as never, cancelReason: 'mentionRemoved' })).toBe(true)
    expect(canNavigateToRequestComment({ message: 'message' as never, cancelReason: 'messageRemoved' })).toBe(false)
    expect(canNavigateToRequestComment({})).toBe(false)
  })
})
