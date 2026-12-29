// SPDX-License-Identifier: EPL-2.0

import { ActionRequestStatus, type ActionRequest } from '@hcengineering/action-request'
import type { Person } from '@hcengineering/contact'
import type { Ref } from '@hcengineering/core'
import { withoutOpenActionRequests } from '../duplicates'

const request = (assignee: string, status: ActionRequestStatus): Pick<ActionRequest, 'assignee' | 'status'> => ({
  assignee: assignee as Ref<Person>,
  status
})

describe('withoutOpenActionRequests', () => {
  it('excludes recipients with pending or responded requests on the comment', () => {
    const recipients = ['alice', 'bob', 'carol'] as Array<Ref<Person>>
    const existing = [request('alice', ActionRequestStatus.Pending), request('bob', ActionRequestStatus.Responded)]
    expect(withoutOpenActionRequests(recipients, existing)).toEqual(['carol'])
  })

  it('allows a new request after completion or cancellation', () => {
    const recipients = ['alice', 'bob'] as Array<Ref<Person>>
    const existing = [request('alice', ActionRequestStatus.Completed), request('bob', ActionRequestStatus.Cancelled)]
    expect(withoutOpenActionRequests(recipients, existing)).toEqual(recipients)
  })
})
