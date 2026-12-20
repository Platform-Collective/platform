<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let tooltip: { label: string } | undefined = undefined
</script>

<button type="button" aria-label={tooltip?.label} on:click>…</button>
