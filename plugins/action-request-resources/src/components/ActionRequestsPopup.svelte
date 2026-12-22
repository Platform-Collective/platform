<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import actionRequest, { type ActionRequest } from '@hcengineering/action-request'
  import type { Person } from '@hcengineering/contact'
  import { createQuery, getClient } from '@hcengineering/presentation'
  import type { Issue } from '@hcengineering/tracker'
  import { Label, Modal, deviceOptionsStore as deviceInfo } from '@hcengineering/ui'
  import { createEventDispatcher, onMount } from 'svelte'
  import { isOpenActionRequest } from '../permissions'
  import { getCurrentPersonRef } from '../utils'
  import { showActionRequestError } from '../errors'
  import ActionRequestRow from './ActionRequestRow.svelte'

  export let issue: Issue

  const client = getClient()
  const dispatch = createEventDispatcher<{ close: undefined }>()
  const query = createQuery()
  let requests: ActionRequest[] = []
  let currentPerson: Person['_id'] | undefined

  $: query.query(
    actionRequest.class.ActionRequest,
    { attachedTo: issue._id },
    (result) => {
      requests = result
    },
    { sort: { createdOn: -1 } }
  )
  $: openRequests = requests.filter(isOpenActionRequest)
  $: closedRequests = requests.filter((request) => !isOpenActionRequest(request))

  onMount(async () => {
    try {
      currentPerson = await getCurrentPersonRef(client)
    } catch (error: unknown) {
      await showActionRequestError(actionRequest.string.LoadFailed, error)
    }
  })
</script>

<Modal
  type="type-popup"
  width={$deviceInfo.isMobile ? undefined : 'large'}
  maxWidth="100vw"
  label={actionRequest.string.ActionRequestsWithCount}
  labelProps={{ count: requests.length }}
  hideFooter
  on:close
>
  <div class="request-list">
    <section>
      <h3><Label label={actionRequest.string.OpenRequests} params={{ count: openRequests.length }} /></h3>
      {#each openRequests as request (request._id)}
        <ActionRequestRow {request} {issue} {currentPerson} on:navigate={() => dispatch('close')} />
      {:else}
        <p class="empty"><Label label={actionRequest.string.NoOpenRequests} /></p>
      {/each}
    </section>
    <section>
      <h3><Label label={actionRequest.string.ClosedRequests} params={{ count: closedRequests.length }} /></h3>
      {#each closedRequests as request (request._id)}
        <ActionRequestRow {request} {issue} {currentPerson} on:navigate={() => dispatch('close')} />
      {:else}
        <p class="empty"><Label label={actionRequest.string.NoClosedRequests} /></p>
      {/each}
    </section>
  </div>
</Modal>

<style lang="scss">
  .request-list {
    min-width: 0;
  }

  h3 {
    margin: 0.5rem 0 0;
    font-size: 0.9375rem;
  }

  .empty {
    color: var(--theme-dark-color);
    overflow-wrap: anywhere;
  }
</style>
