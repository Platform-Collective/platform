// SPDX-License-Identifier: EPL-2.0

import type { ActionRequest } from '@hcengineering/action-request'
import actionRequest, { actionRequestId } from '@hcengineering/action-request'
import type { Person } from '@hcengineering/contact'
import { getCurrentAccount, type Ref } from '@hcengineering/core'
import { createQuery, onClient, pluginConfigurationStore } from '@hcengineering/presentation'
import { workspaceId } from '@hcengineering/ui'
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

workspaceId.subscribe(() => {
  requestGeneration++
  clearRequests()
  currentPersonRefStore.set(undefined)
})

let reconnect: (() => void) | undefined

pluginConfigurationStore.subscribe((configs) => {
  requestGeneration++
  clearRequests()
  currentPersonRefStore.set(undefined)
  if (configs.has(actionRequestId)) reconnect?.()
})

onClient((client, account) => {
  reconnect = () => {
    const workspace = get(workspaceId)
    const generation = ++requestGeneration
    const isCurrent = (): boolean =>
      workspace !== undefined &&
      generation === requestGeneration &&
      getCurrentAccount()?.uuid === account.uuid &&
      get(workspaceId) === workspace

    if (!isCurrent()) return
    clearRequests()
    currentPersonRefStore.set(undefined)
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
  }

  if (get(pluginConfigurationStore).has(actionRequestId)) {
    reconnect()
  } else {
    requestGeneration++
    clearRequests()
    currentPersonRefStore.set(undefined)
  }
})
