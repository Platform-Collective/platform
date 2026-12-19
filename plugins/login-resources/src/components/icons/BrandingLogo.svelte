<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { getMetadata } from '@hcengineering/platform'
  import { themeStore } from '@hcengineering/ui'
  import login from '../../plugin'

  // 'large' above the login card, 'small' in the onboarding header
  export let size: 'large' | 'small' = 'large'

  const logo = getMetadata(login.metadata.LoginLogo)

  $: src = $themeStore.dark ? (logo?.dark ?? logo?.light) : logo?.light
</script>

{#if src !== undefined}
  <img class="branding-logo {size}" {src} alt={logo?.alt ?? ''} />
{/if}

<style lang="scss">
  .branding-logo {
    display: block;
    width: auto;
    max-width: 100%;
    object-fit: contain;
    user-select: none;
    pointer-events: none;

    &.large {
      height: 2.25rem;
    }
    &.small {
      height: 1.5rem;
    }
  }
</style>
