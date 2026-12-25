<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let actions: { label: string, action: () => Promise<void> }[] = []
</script>

{#each actions as { label, action }}
  <button on:click={action}>{label}</button>
{/each}
