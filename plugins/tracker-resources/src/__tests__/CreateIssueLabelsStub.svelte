<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { createEventDispatcher } from 'svelte'

  export let props: { items?: Array<{ title: string }> } = {}

  const dispatch = createEventDispatcher<{ open: { _id: string, title: string, color: number } }>()
</script>

{#if props.items !== undefined}
  <output data-testid="label-count">{props.items.length}</output>
  {#each ['Bug', 'Docs'] as title, color}
    <button
      type="button"
      data-testid="add-{title}"
      on:click={() => {
        dispatch('open', { _id: title, title, color })
      }}
    />
  {/each}
{/if}
