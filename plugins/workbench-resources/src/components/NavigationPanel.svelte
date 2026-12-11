<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { IntlString } from '@hcengineering/platform'
  import { AdaptiveOverlay } from '@hcengineering/ui'
  import workbench from '../plugin'

  export let overlay: boolean
  export let label: IntlString
</script>

{#if overlay}
  <AdaptiveOverlay {label} closeLabel={workbench.string.CloseNavigator}>
    <div class="navigation-content"><slot /></div>
  </AdaptiveOverlay>
{:else}
  <slot />
{/if}

<style lang="scss">
  .navigation-content {
    min-width: 0;
    overflow-wrap: anywhere;

    :global(.antiPanel-navigator) {
      position: static;
      width: 100%;
      min-width: 0;
      max-width: none;
      height: auto;
      border: 0;
    }

    :global(.hulyNavPanel-container),
    :global(.hulyComponent-content__column) {
      height: auto;
      min-height: 0;
      overflow: visible;
    }

    :global(.scroller-container),
    :global(.scroll) {
      overflow: visible !important;
      max-height: none;
    }

    :global(button),
    :global(a) {
      min-height: 44px;
      min-width: 44px;
    }

    :global(.overflow-label) {
      white-space: normal;
      overflow: visible;
      text-overflow: clip;
      overflow-wrap: anywhere;
    }

    :global(.hulyNavItem-chevron) {
      margin-left: 0.5rem !important;
    }

    :global(.hulyNavItem-actions),
    :global(.hulyNavGroup-header__tools),
    :global(.hulyNavGroup-header__actions) {
      display: flex;
      visibility: visible;
      opacity: 1;
    }
  }
</style>
