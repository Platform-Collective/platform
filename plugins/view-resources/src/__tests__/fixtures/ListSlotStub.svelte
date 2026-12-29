<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let isExpanded: boolean = true
</script>

{#if isExpanded}
  <slot />
{/if}
