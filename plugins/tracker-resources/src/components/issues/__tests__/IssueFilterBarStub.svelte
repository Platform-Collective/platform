<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Doc, DocumentQuery } from '@hcengineering/core'
  import { createEventDispatcher } from 'svelte'

  export let query: DocumentQuery<Doc>
  const dispatch = createEventDispatcher()
  function settle(event: MouseEvent): void {
    dispatch('settled', { query, source: query, filters: (event as unknown as CustomEvent).detail })
  }
</script>

<button
  data-settle
  data-status={JSON.stringify(query.status)}
  on:click={settle}
>Settle</button>
