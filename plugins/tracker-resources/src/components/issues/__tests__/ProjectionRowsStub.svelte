<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Doc } from '@hcengineering/core'
  export let docs: Doc[] = []
  export let docObject: Doc | undefined = undefined
  export let dragItem = {}
</script>

{#each docs as doc (doc._id)}
  <span data-projected-row>{doc._id}</span>
{/each}
{#if docObject !== undefined}
  <span data-projected-row>{docObject._id}</span>
{/if}
