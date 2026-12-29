// SPDX-License-Identifier: EPL-2.0

import type { ActionRequest } from '@hcengineering/action-request'
import type { Person } from '@hcengineering/contact'
import type { Ref } from '@hcengineering/core'
import { isOpenActionRequest } from './permissions'

export function withoutOpenActionRequests<T extends Ref<Person>> (
  recipients: T[],
  requests: Array<Pick<ActionRequest, 'assignee' | 'status'>>
): T[] {
  const assigned = new Set<Ref<Person>>(requests.filter(isOpenActionRequest).map((request) => request.assignee))
  return recipients.filter((recipient) => !assigned.has(recipient))
}
