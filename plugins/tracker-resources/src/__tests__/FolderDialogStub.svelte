<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Status } from '@hcengineering/platform'

  export let label = ''
  export let disabled = false
  export let status: Status<{ folder?: string }> | undefined = undefined
</script>

{#if status !== undefined}
  <span>{status.code} {status.params.folder}</span>
{:else}
  <button {disabled} on:click>{label}</button>
{/if}
<slot />
