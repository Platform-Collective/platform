<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import actionRequest from '@hcengineering/action-request'
  export let items: string[] = []
  export let value: number | null = null
  export let disabled = false
  export let loading = false
  export let kind = ''
  export let label = ''
</script>

{#if kind === 'primary' || kind === 'secondary' || kind === 'ghost'}
  <button disabled={disabled || loading} data-kind={kind} on:click>{label}</button>
{:else if label === actionRequest.string.Assignee}
  <input
    aria-label="Recipients"
    value={items.join(',')}
    on:input={(event) => (items = event.currentTarget.value.split(','))}
  />
{:else}
  <input aria-label="Due date" type="number" bind:value />
{/if}
