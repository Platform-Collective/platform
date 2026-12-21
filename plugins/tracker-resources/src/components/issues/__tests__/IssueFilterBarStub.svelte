<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Doc, DocumentQuery } from '@hcengineering/core'
  import { createEventDispatcher } from 'svelte'

  export let query: DocumentQuery<Doc>
  const dispatch = createEventDispatcher()
</script>

<button
  data-settle
  data-status={JSON.stringify(query.status)}
  on:click={(event) => dispatch('settled', { query, source: query, filters: (event as unknown as CustomEvent).detail })}
>Settle</button>
