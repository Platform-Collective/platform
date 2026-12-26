// SPDX-License-Identifier: EPL-2.0

import { ActionRequestStatus, type ActionRequest } from '@hcengineering/action-request'
import type { Person } from '@hcengineering/contact'
import type { Ref } from '@hcengineering/core'
import { getActionRequestActions, isOpenActionRequest } from '../permissions'

const request = (status: ActionRequestStatus, cancelReason?: ActionRequest['cancelReason']): ActionRequest =>
  ({ requester: 'requester', assignee: 'assignee', status, cancelReason }) as unknown as ActionRequest

describe('getActionRequestActions', () => {
  it('allows a pending recipient to reply but not to administer the request', () => {
    expect(getActionRequestActions(request(ActionRequestStatus.Pending), 'assignee' as Ref<Person>)).toEqual({
      canReply: true,
      canComplete: false,
      canReopen: false,
      canWithdraw: false,
      canEditDueDate: false
    })
  })

  it('allows the requester to complete, withdraw and change due date while open', () => {
    const actions = getActionRequestActions(request(ActionRequestStatus.Responded), 'requester' as Ref<Person>)
    expect(actions).toMatchObject({ canComplete: true, canWithdraw: true, canEditDueDate: true, canReopen: false })
  })

  it('allows reopening completed and manually withdrawn requests only', () => {
    expect(getActionRequestActions(request(ActionRequestStatus.Completed), 'requester' as Ref<Person>).canReopen).toBe(
      true
    )
    expect(
      getActionRequestActions(request(ActionRequestStatus.Cancelled, 'manual'), 'requester' as Ref<Person>).canReopen
    ).toBe(true)
    expect(
      getActionRequestActions(request(ActionRequestStatus.Cancelled, 'mentionRemoved'), 'requester' as Ref<Person>)
        .canReopen
    ).toBe(false)
  })

  it('offers no role actions to another project member', () => {
    expect(getActionRequestActions(request(ActionRequestStatus.Pending), 'other' as Ref<Person>)).toEqual({
      canReply: false,
      canComplete: false,
      canReopen: false,
      canWithdraw: false,
      canEditDueDate: false
    })
  })

  it('treats pending and responded as the only open states', () => {
    expect(isOpenActionRequest(request(ActionRequestStatus.Pending))).toBe(true)
    expect(isOpenActionRequest(request(ActionRequestStatus.Responded))).toBe(true)
    expect(isOpenActionRequest(request(ActionRequestStatus.Completed))).toBe(false)
    expect(isOpenActionRequest(request(ActionRequestStatus.Cancelled))).toBe(false)
  })
})
