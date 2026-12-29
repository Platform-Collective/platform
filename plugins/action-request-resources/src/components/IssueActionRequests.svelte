<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import actionRequest from '@hcengineering/action-request'
  import { createQuery } from '@hcengineering/presentation'
  import type { Issue } from '@hcengineering/tracker'
  import { Button, showPopup } from '@hcengineering/ui'
  import ActionRequestsPopup from './ActionRequestsPopup.svelte'

  export let value: Issue | undefined = undefined
  export let object: Issue | undefined = undefined

  const query = createQuery()
  let count = 0
  $: issue = value ?? object
  $: if (issue !== undefined) {
    const issueId = issue._id
    query.query(
      actionRequest.class.ActionRequest,
      { attachedTo: issueId },
      (result) => {
        count = result.length
      },
      { projection: { _id: 1 } }
    )
  } else {
    query.unsubscribe()
    count = 0
  }

  function openRequests(): void {
    if (issue !== undefined) showPopup(ActionRequestsPopup, { issue }, 'center')
  }
</script>

{#if issue}
  <Button
    icon={actionRequest.icon.ActionRequests}
    label={actionRequest.string.ActionRequestsWithCount}
    labelParams={{ count }}
    kind="ghost"
    size="small"
    on:click={openRequests}
  />
{/if}
