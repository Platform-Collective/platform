<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let alt: string | undefined = undefined
  // The stored file stays reachable when the browser cannot show it (for example HEIC or TIFF).
  export let href: string | undefined = undefined
</script>

{#if href !== undefined && href !== ''}
  <a class="broken-image" {href} target="_blank" rel="noopener noreferrer" download={alt} title={alt}
    >⚠{#if alt}
      {alt}{/if}</a
  >
{:else}
  <span class="broken-image" role="img" aria-label={alt} title={alt}
    >⚠{#if alt}
      {alt}{/if}</span
  >
{/if}

<style>
  .broken-image {
    display: inline-block;
    padding: 0.125rem 0.25rem;
    border: 1px solid currentColor;
  }
</style>
