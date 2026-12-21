<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Doc, DocumentQuery } from '@hcengineering/core'
  import { filterStore } from '@hcengineering/view-resources'
  import { createEventDispatcher } from 'svelte'

  export let query: DocumentQuery<Doc>
  const dispatch = createEventDispatcher()
</script>

<button
  data-settle
  data-status={JSON.stringify(query.status)}
  on:click={() => dispatch('settled', { query, source: query, filters: $filterStore })}
>Settle</button>
