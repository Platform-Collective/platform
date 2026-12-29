<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { onMount } from 'svelte'

  export let label: string
  export let focus = false

  let button: HTMLButtonElement

  onMount(() => {
    if (focus) button.focus()
  })
</script>

<button bind:this={button} data-label={label} on:click />
