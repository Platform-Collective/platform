// SPDX-License-Identifier: EPL-2.0

import actionRequest, { ActionRequestStatus, type ActionRequest } from '@hcengineering/action-request'
import { getActionRequestStatusDetails, getActionRequestStatusLabel } from '../status-details'

function request (status: ActionRequestStatus, overrides: Partial<ActionRequest> = {}): ActionRequest {
  return { status, ...overrides } as unknown as ActionRequest
}

describe('action request status details', () => {
  it('shows an open request without a response or resolution time', () => {
    const value = request(ActionRequestStatus.Pending)
    expect(getActionRequestStatusLabel(value)).toBe(actionRequest.string.Pending)
    expect(getActionRequestStatusDetails(value)).toEqual([])
  })

  it('shows when a request was answered', () => {
    const value = request(ActionRequestStatus.Responded, { respondedOn: 12 })
    expect(getActionRequestStatusLabel(value)).toBe(actionRequest.string.Responded)
    expect(getActionRequestStatusDetails(value)).toEqual([{ label: actionRequest.string.RespondedOn, value: 12 }])
  })

  it('shows when a request was completed', () => {
    const value = request(ActionRequestStatus.Completed, { respondedOn: 12, resolvedOn: 34 })
    expect(getActionRequestStatusLabel(value)).toBe(actionRequest.string.Completed)
    expect(getActionRequestStatusDetails(value)).toEqual([
      { label: actionRequest.string.RespondedOn, value: 12 },
      { label: actionRequest.string.CompletedOn, value: 34 }
    ])
  })

  it('shows when a request was withdrawn', () => {
    const value = request(ActionRequestStatus.Cancelled, { resolvedOn: 56, cancelReason: 'manual' })
    expect(getActionRequestStatusLabel(value)).toBe(actionRequest.string.CancelledManual)
    expect(getActionRequestStatusDetails(value)).toEqual([{ label: actionRequest.string.CancelledOn, value: 56 }])
  })
})
