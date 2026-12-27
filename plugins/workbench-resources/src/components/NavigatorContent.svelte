<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Ref, Space } from '@hcengineering/core'
  import { Button, Component } from '@hcengineering/ui'
  import type { Application, NavigatorModel } from '@hcengineering/workbench'
  import { createEventDispatcher } from 'svelte'
  import workbench from '../plugin'
  import NavFooter from './NavFooter.svelte'
  import NavHeader from './NavHeader.svelte'
  import Navigator from './Navigator.svelte'

  export let currentApplication: Application | undefined
  export let currentSpace: Ref<Space> | undefined
  export let currentSpecial: string | undefined
  export let currentFragment: string | undefined
  export let navigatorModel: NavigatorModel | undefined
  export let compact = false

  const dispatch = createEventDispatcher<{ close: void, open: void }>()
</script>

<div
  class="antiPanel-wrap__content hulyNavPanel-container"
  class:compact
  class:antiPopup={compact}
  class:antiPanel-navigator={compact}
>
  {#if compact}
    <Button label={workbench.string.HideMenu} height="44px" on:click={() => dispatch('close')} />
  {/if}
  {#if currentApplication}
    <NavHeader label={currentApplication.label}>
      {#if currentApplication.navHeaderActions != null}
        <Component
          is={currentApplication.navHeaderActions}
          props={{
            currentSpace,
            currentSpecial,
            currentFragment
          }}
        />
      {/if}
    </NavHeader>
    {#if currentApplication.navHeaderComponent}
      <Component
        is={currentApplication.navHeaderComponent}
        props={{
          currentSpace,
          currentSpecial,
          currentFragment
        }}
        shrink
      />
    {/if}
  {/if}
  <Navigator
    {currentSpace}
    {currentSpecial}
    {currentFragment}
    model={navigatorModel}
    {currentApplication}
    on:open={() => dispatch(compact ? 'close' : 'open')}
  />
  <NavFooter>
    {#if currentApplication && currentApplication.navFooterComponent}
      <Component is={currentApplication.navFooterComponent} props={{ currentSpace }} />
    {/if}
  </NavFooter>
</div>

<style lang="scss">
  .compact {
    width: 100%;
    max-height: 100%;
    overflow: auto;
  }
</style>
