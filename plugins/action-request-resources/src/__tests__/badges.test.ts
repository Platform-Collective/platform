// SPDX-License-Identifier: EPL-2.0

import { ActionRequestStatus, type ActionRequest } from '@hcengineering/action-request'
import type { Person } from '@hcengineering/contact'
import type { Ref } from '@hcengineering/core'
import type { Issue } from '@hcengineering/tracker'
import { getActionRequestBadges } from '../badges'

const me = 'me' as Ref<Person>
const issue = 'issue' as Ref<Issue>
const request = (requester: string, assignee: string, status = ActionRequestStatus.Pending): ActionRequest =>
  ({ attachedTo: issue, requester, assignee, status }) as unknown as ActionRequest

describe('getActionRequestBadges', () => {
  it('distinguishes a response I owe from a response I wait for', () => {
    const requests = [request('other', me), request(me, 'other', ActionRequestStatus.Responded)]
    expect(getActionRequestBadges(requests, issue, me)).toEqual({ responseRequired: true, waitingForResponse: true })
  })

  it('shows only the applicable role badge', () => {
    expect(getActionRequestBadges([request('other', me)], issue, me)).toEqual({
      responseRequired: true,
      waitingForResponse: false
    })
    expect(getActionRequestBadges([request(me, 'other')], issue, me)).toEqual({
      responseRequired: false,
      waitingForResponse: true
    })
  })

  it('hides the required badge as soon as the recipient has responded', () => {
    expect(getActionRequestBadges([request('other', me, ActionRequestStatus.Responded)], issue, me)).toEqual({
      responseRequired: false,
      waitingForResponse: false
    })
    expect(getActionRequestBadges([request(me, 'other', ActionRequestStatus.Responded)], issue, me)).toEqual({
      responseRequired: false,
      waitingForResponse: true
    })
  })

  it('hides badges for closed requests, other issues and uninvolved users', () => {
    const otherIssue: ActionRequest = { ...request('other', me), attachedTo: 'other-issue' as Ref<Issue> }
    const requests = [
      request('other', me, ActionRequestStatus.Completed),
      request(me, 'other', ActionRequestStatus.Cancelled),
      otherIssue
    ]
    expect(getActionRequestBadges(requests, issue, me)).toEqual({ responseRequired: false, waitingForResponse: false })
    expect(getActionRequestBadges([request('other', me)], issue, 'another' as Ref<Person>)).toEqual({
      responseRequired: false,
      waitingForResponse: false
    })
  })
})
