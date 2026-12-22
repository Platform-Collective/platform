// SPDX-License-Identifier: EPL-2.0

import { ActionRequestStatus, type ActionRequest } from '@hcengineering/action-request'
import type { Person } from '@hcengineering/contact'
import type { DocumentQuery, Ref } from '@hcengineering/core'
import {
  buildMyOpenActionRequestsQueries,
  buildNavigatorQuery,
  matchesNavigatorRequest,
  mergeMyOpenActionRequests
} from '../queries'

const me = 'me' as Ref<Person>

describe('action request queries', () => {
  it('uses open request queries for both current-user roles', () => {
    const status = { $in: [ActionRequestStatus.Pending, ActionRequestStatus.Responded] }
    expect(buildMyOpenActionRequestsQueries(me)).toEqual([
      { status, assignee: me },
      { status, requester: me }
    ])
  })

  it('deduplicates requests that match both roles', () => {
    const both = { _id: 'both' } as unknown as ActionRequest
    const other = { _id: 'other' } as unknown as ActionRequest
    expect(mergeMyOpenActionRequests([[both], [both, other]])).toEqual([both, other])
  })

  it('shows only requests awaiting my response in To me', () => {
    const query: DocumentQuery<ActionRequest> = buildNavigatorQuery('to-me', me)
    expect(query).toEqual({ assignee: me, status: ActionRequestStatus.Pending })
  })

  it('shows pending and responded requests per recipient in From me', () => {
    expect(buildNavigatorQuery('from-me', me)).toEqual({
      requester: me,
      status: { $in: [ActionRequestStatus.Pending, ActionRequestStatus.Responded] }
    })
  })

  it('matches each personal mode against the other party', () => {
    const incoming = {
      status: ActionRequestStatus.Pending,
      assignee: me,
      requester: 'other'
    } as unknown as ActionRequest
    const outgoing = {
      status: ActionRequestStatus.Responded,
      assignee: 'other',
      requester: me
    } as unknown as ActionRequest
    expect(matchesNavigatorRequest(incoming, 'to-me', me)).toBe(true)
    expect(matchesNavigatorRequest(incoming, 'from-me', me)).toBe(false)
    expect(matchesNavigatorRequest(outgoing, 'from-me', me)).toBe(true)
    expect(matchesNavigatorRequest(outgoing, 'to-me', me)).toBe(false)
  })

  it('keeps completed requests out of both personal modes', () => {
    const completed = { status: ActionRequestStatus.Completed, assignee: me, requester: me } as unknown as ActionRequest
    expect(matchesNavigatorRequest(completed, 'to-me', me)).toBe(false)
    expect(matchesNavigatorRequest(completed, 'from-me', me)).toBe(false)
  })
})
