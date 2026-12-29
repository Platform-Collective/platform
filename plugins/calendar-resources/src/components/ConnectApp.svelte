<!--
//
// Copyright © 2023 Hardcore Engineering Inc.
//
-->
<script lang="ts">
  import { getMetadata } from '@hcengineering/platform'
  import presentation from '@hcengineering/presentation'
  import ui, { Button, Label } from '@hcengineering/ui'
  import { onMount } from 'svelte'
  import calendar from '../plugin'

  const integrationError = new URLSearchParams(window.location.search).get('integrationError')
  const error =
    integrationError === null
      ? null
      : integrationError === calendar.string.NotAllPermissions
        ? calendar.string.NotAllPermissions
        : calendar.string.IntegrationFailed

  const opener = window.opener as Window | null
  const hasOpener = opener !== null && !opener.closed

  onMount(() => {
    if (hasOpener) {
      opener.postMessage({ type: 'calendar-auth-result', error }, window.location.origin)
      if (error === null) {
        window.close()
      }
    }
  })
</script>

{#if error !== null || !hasOpener}
  <main class="connection-result">
    <h1><Label label={calendar.string.ConnectCalendar} /></h1>
    {#if error !== null}
      <p role="alert"><Label label={error} /></p>
    {:else}
      <p role="status"><Label label={calendar.string.ConnectionSucceeded} /></p>
    {/if}
    <p><Label label={calendar.string.ReturnToHuly} params={{ title: getMetadata(ui.metadata.PlatformTitle) }} /></p>
    {#if hasOpener}
      <Button label={presentation.string.Close} kind="primary" on:click={() => window.close()} />
    {/if}
  </main>
{/if}

<style>
  .connection-result {
    max-width: 32rem;
    margin: 4rem auto;
    padding: 1.5rem;
  }

  h1 {
    font-size: 1.25rem;
  }

  p {
    margin: 1rem 0;
  }
</style>
