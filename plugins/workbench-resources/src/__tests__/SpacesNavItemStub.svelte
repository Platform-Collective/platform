<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Action } from '@hcengineering/ui'

  export let _id: string
  export let actions: () => Promise<Action[]>
</script>

{#await actions() then items}
  {#each items as item (item.label)}
    <button
      data-row={_id}
      on:click={(event): void => {
        void item.action(_id, event)
      }}>{item.label}</button
    >
  {/each}
{/await}
