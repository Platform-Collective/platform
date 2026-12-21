<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import actionRequest, { type ActionRequestTarget } from '@hcengineering/action-request'
  import { Label, tooltip, deviceOptionsStore as deviceInfo } from '@hcengineering/ui'
  import { getActionRequestBadges } from '../badges'
  import { currentPersonRefStore, myOpenActionRequestsStore } from '../stores'

  export let value: ActionRequestTarget

  $: badges = getActionRequestBadges($myOpenActionRequestsStore, value._id, $currentPersonRefStore)
</script>

{#if badges.responseRequired || badges.waitingForResponse}
  <span class="request-badges">
    {#if badges.responseRequired}
      <span class="badge required" use:tooltip={{ label: actionRequest.string.ResponseRequired }}>
        {#if $deviceInfo.isMobile}
          <span aria-hidden="true"><Label label={actionRequest.string.ResponseRequiredShort} /></span>
          <span class="visually-hidden"><Label label={actionRequest.string.ResponseRequired} /></span>
        {:else}
          <Label label={actionRequest.string.ResponseRequired} />
        {/if}
      </span>
    {/if}
    {#if badges.waitingForResponse}
      <span class="badge waiting" use:tooltip={{ label: actionRequest.string.WaitingForResponse }}>
        {#if $deviceInfo.isMobile}
          <span aria-hidden="true"><Label label={actionRequest.string.WaitingForResponseShort} /></span>
          <span class="visually-hidden"><Label label={actionRequest.string.WaitingForResponse} /></span>
        {:else}
          <Label label={actionRequest.string.WaitingForResponse} />
        {/if}
      </span>
    {/if}
  </span>
{/if}

<style lang="scss">
  .request-badges {
    display: inline-flex;
    flex-wrap: nowrap;
    flex-shrink: 0;
    gap: 0.25rem;
    min-width: 0;
  }

  .badge {
    flex-shrink: 0;
    padding: 0.125rem 0.375rem;
    border: 1px solid currentColor;
    border-radius: 0.25rem;
    font-size: 0.75rem;
    line-height: 1.25;
    white-space: nowrap;
  }

  .required {
    color: var(--theme-warning-color);
    background: var(--theme-warning-bg-color, transparent);
  }

  .waiting {
    color: var(--theme-primary-color);
    background: var(--theme-primary-bg-color, transparent);
  }

  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
</style>
