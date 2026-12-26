<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { createEventDispatcher } from 'svelte'

  export let isAside = false

  const dispatch = createEventDispatcher<{ close: undefined }>()

  function close(): void {
    dispatch('close')
  }
</script>

{#if isAside}
  <button type="button" id="panel-close" on:click={close}>Close</button>
{/if}
<slot name="title" />
<slot />
<slot name="aside" />
