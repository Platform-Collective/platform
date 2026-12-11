<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { createEventDispatcher } from 'svelte'
  export let onReplace: () => void
  const dispatch = createEventDispatcher()
</script>

<div role="dialog" aria-modal="true" aria-label="Child selection">
  <label>Selection <input /></label>
  <button on:click={onReplace}>Replace selection</button>
  <button
    on:click={() => {
      dispatch('close')
    }}>Confirm selection</button
  >
</div>
