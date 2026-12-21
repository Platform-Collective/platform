<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { createEventDispatcher } from 'svelte'

  export let items: Array<{ id: string, label: string }> = []
  export let selected: string | undefined = undefined
  export let disabled = false

  const dispatch = createEventDispatcher<{ selected: string }>()
</script>

<div data-testid="workspace-theme-dropdown" data-selected={selected}>
  {#each items as item}
    <button data-theme-id={item.id} {disabled} on:click={() => dispatch('selected', item.id)}>
      {item.id === '' ? 'Default theme' : item.label}
    </button>
  {/each}
</div>
