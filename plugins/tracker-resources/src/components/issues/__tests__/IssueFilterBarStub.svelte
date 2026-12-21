<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Doc, DocumentQuery } from '@hcengineering/core'
  import { filterStore } from '@hcengineering/view-resources'
  import { createEventDispatcher } from 'svelte'

  export let query: DocumentQuery<Doc>
  const dispatch = createEventDispatcher()
  $: dispatch('settled', { query, source: query, filters: $filterStore })
</script>
