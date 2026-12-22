<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { createEventDispatcher } from 'svelte'

  export let label: string
  const dispatch = createEventDispatcher<{ click: void }>()
</script>

<button data-retry on:click={() => dispatch('click')}>{label}</button>
