<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Doc } from '@hcengineering/core'
  export let docs: Doc[]
  export let dragItem = {}
</script>

{#each docs as doc (doc._id)}
  <span data-projected-row>{doc._id}</span>
{/each}
