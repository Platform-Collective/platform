// SPDX-License-Identifier: EPL-2.0

import type { ActionRequest } from '@hcengineering/action-request'
import actionRequest from '@hcengineering/action-request'
import type { Person } from '@hcengineering/contact'
import { getCurrentAccount, type Ref } from '@hcengineering/core'
import { createQuery, onClient } from '@hcengineering/presentation'
import { rootBarIdentity, workspaceId } from '@hcengineering/ui'
import { get, writable } from 'svelte/store'
import { buildMyOpenActionRequestsQueries, mergeMyOpenActionRequests } from './queries'
import { getCurrentPersonRef } from './utils'
import { showActionRequestError } from './errors'

export const currentPersonRefStore = writable<Ref<Person> | null | undefined>(undefined)
export const myOpenActionRequestsStore = writable<ActionRequest[]>([])

const requestsQueries = [createQuery(true), createQuery(true)]
let requestGeneration = 0

function clearRequests (): void {
  requestsQueries.forEach((query) => {
    query.unsubscribe()
  })
  myOpenActionRequestsStore.set([])
}

rootBarIdentity.subscribe(() => {
  requestGeneration++
  clearRequests()
  currentPersonRefStore.set(undefined)
})

onClient((client, account) => {
  const identity = get(rootBarIdentity)
  const generation = ++requestGeneration
  const isCurrent = (): boolean =>
    identity !== undefined &&
    get(rootBarIdentity) === identity &&
    generation === requestGeneration &&
    identity.account === account.uuid &&
    getCurrentAccount()?.uuid === identity.account &&
    get(workspaceId) === identity.workspace

  if (!isCurrent()) return
  clearRequests()
  if (!isCurrent()) return
  void getCurrentPersonRef(client)
    .then((person) => {
      if (!isCurrent()) return
      currentPersonRefStore.set(person)
      if (!isCurrent() || person === undefined) return
      const requestBranches: ActionRequest[][] = [[], []]
      buildMyOpenActionRequestsQueries(person).forEach((query, index) => {
        requestsQueries[index].query(actionRequest.class.ActionRequest, query, (result) => {
          if (!isCurrent()) return
          requestBranches[index] = result
          myOpenActionRequestsStore.set(mergeMyOpenActionRequests(requestBranches))
        })
      })
    })
    .catch((error: unknown) => {
      if (!isCurrent()) return
      clearRequests()
      if (!isCurrent()) return
      currentPersonRefStore.set(null)
      if (isCurrent()) void showActionRequestError(actionRequest.string.LoadFailed, error, isCurrent)
    })
})
