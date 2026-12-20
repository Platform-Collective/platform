<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { createEventDispatcher } from 'svelte'

  export let label: string
  export let backgroundColor: string
  export let isRemovable: boolean

  const dispatch = createEventDispatcher<{ remove: void }>()

  function remove (): void {
    dispatch('remove')
  }
</script>

<div style:background-color={backgroundColor}>
  <span>{label}</span>
  {#if isRemovable}
    <button type="button" aria-label="Remove {label}" on:click={remove}>×</button>
  {/if}
</div>
