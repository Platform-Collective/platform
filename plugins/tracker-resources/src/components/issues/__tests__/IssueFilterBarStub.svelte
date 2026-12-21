<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Doc, DocumentQuery } from '@hcengineering/core'
  import { filterStore } from '@hcengineering/view-resources'
  import type { Filter } from '@hcengineering/view'
  import { createEventDispatcher, tick } from 'svelte'

  export let query: DocumentQuery<Doc>
  const dispatch = createEventDispatcher()
  async function notify(source: DocumentQuery<Doc>, filters: Filter[]): Promise<void> {
    await tick()
    dispatch('settled', { query: source, source, filters })
  }
  $: void notify(query, $filterStore)
</script>
