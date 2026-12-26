<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let icon = ''
  export let disabled = false
</script>

{#if icon}
  <button {disabled} on:click>{icon}</button>
{:else}
  <div class="hulyModal-container">
    <slot name="beforeTitle" />
    <slot name="title" />
    <slot name="actions" />
    <slot />
  </div>
{/if}
