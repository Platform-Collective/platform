<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Doc, DocumentQuery } from '@hcengineering/core'
  import type { Filter } from '@hcengineering/view'
  import { createEventDispatcher } from 'svelte'

  export let query: DocumentQuery<Doc>
  const dispatch = createEventDispatcher<{
    settled: { query: DocumentQuery<Doc>, source: DocumentQuery<Doc>, filters: Filter[] }
  }>()
  function settle(event: MouseEvent): void {
    dispatch('settled', { query, source: query, filters: (event as unknown as CustomEvent<Filter[]>).detail })
  }
</script>

<button
  data-settle
  data-status={JSON.stringify(query.status)}
  on:click={settle}
>Settle</button>
