<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { createEventDispatcher } from 'svelte'

  export let items: Array<{ id: string | number }> = []
  export let selected: string | number | undefined
  export let disabled: boolean = false

  const dispatch = createEventDispatcher<{ selected: string | number | undefined }>()
</script>

<span data-selected={selected} data-disabled={disabled}>
  {#each items as item}
    <button data-choice={item.id} {disabled} on:click={() => dispatch('selected', item.id)}>{item.id}</button>
  {/each}
</span>
