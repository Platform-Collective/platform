<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let query: string | undefined = ''
</script>

<input aria-label="Settings search" bind:value={query} />
