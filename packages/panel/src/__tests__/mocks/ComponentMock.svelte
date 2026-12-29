<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { SvelteComponent } from 'svelte'

  export let is: typeof SvelteComponent | undefined = undefined
  export let props: Record<string, unknown> = {}
  export let innerRef: SvelteComponent | undefined = undefined
</script>

<svelte:component this={is} bind:this={innerRef} {...props} />
