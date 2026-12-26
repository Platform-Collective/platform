<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let id: string | undefined = undefined
  export let tooltip: { label: string }
</script>

<button {id} aria-label={tooltip.label} on:click />
