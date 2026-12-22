<!--
// SPDX-License-Identifier: EPL-2.0
-->
<script lang="ts">
  import { createEventDispatcher } from 'svelte'

  export let showTooltip: { label?: unknown } | undefined = undefined
  const dispatch = createEventDispatcher<{ click: MouseEvent }>()
  function onClick(e: MouseEvent): void {
    dispatch('click', e)
  }
</script>

<button class="buttonMock" data-label={String(showTooltip?.label)} on:click={onClick} />
