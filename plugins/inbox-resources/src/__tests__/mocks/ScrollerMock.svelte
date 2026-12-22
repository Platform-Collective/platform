<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let divScroll: HTMLElement | undefined | null = undefined
</script>

<div bind:this={divScroll}>
  <slot />
</div>
