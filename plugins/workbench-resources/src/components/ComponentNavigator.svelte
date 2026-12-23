<!--
// Copyright © 2024 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
-->

<script lang="ts">
  import { onDestroy } from 'svelte'
  import { Analytics } from '@hcengineering/analytics'
  import { createNavigatorState } from '../navigation'
  import NavigationPanel from './NavigationPanel.svelte'
  import workbench from '../plugin'
  import {
    AnyComponent,
    AnySvelteComponent,
    Button,
    Breadcrumb,
    Component,
    IconAdd,
    IconMenuOpen,
    IconMenuClose,
    ButtonIcon,
    Header,
    Separator,
    showPopup,
    getLocation,
    resolvedLocationStore,
    deviceOptionsStore as deviceInfo,
    defineSeparators,
    twoPanelsSeparators,
    resizeObserver,
    viewportStore,
    closeOverlay
  } from '@hcengineering/ui'
  import { Doc, DocumentQuery, Ref, Space, mergeQueries } from '@hcengineering/core'
  import { IntlString, Asset } from '@hcengineering/platform'

  export let space: Ref<Space> | undefined = undefined
  export let navigationComponent: AnyComponent
  export let navigationComponentProps: Record<string, any> | undefined = undefined
  export let navigationComponentLabel: IntlString
  export let navigationComponentIcon: Asset | undefined = undefined
  export let createComponent: AnyComponent | undefined = undefined
  export let createComponentProps: Record<string, any> = {}
  export let mainComponentLabel: IntlString
  export let mainComponentIcon: Asset | undefined = undefined
  export let mainHeaderComponent: AnyComponent | undefined = undefined
  export let query: DocumentQuery<Doc> = {}
  export let syncWithLocationQuery: boolean = true
  export let mainComponent: AnyComponent | AnySvelteComponent
  export let mainComponentProps = {}
  export let showNavigator: boolean = false
  export let parentKey: string = 'attachedTo'

  const FLOAT_LIMIT = 760

  let parentQuery: DocumentQuery<Doc> = {}
  let resultQuery: DocumentQuery<Doc> = {}
  let spaceQuery: DocumentQuery<Doc> = {}
  $: spaceQuery = space !== undefined ? { space } : {}
  $: resultQuery = mergeQueries(query, mergeQueries(spaceQuery, parentQuery)) ?? {}

  if (syncWithLocationQuery) {
    parentQuery = getLocation()?.query as any
    onDestroy(
      resolvedLocationStore.subscribe((newLocation) => {
        parentQuery = newLocation?.query ?? {}
      })
    )
  }

  function onSelected(e: CustomEvent<any>): void {
    if (syncWithLocationQuery) return
    parentQuery = { [parentKey]: e.detail }
    if ($navigatorOverlay) {
      void closeOverlay().catch(Analytics.handleError)
    }
  }

  function showCreateDialog(): void {
    if (createComponent === undefined) return
    showPopup(createComponent, { ...createComponentProps, space }, 'top')
  }

  defineSeparators('parentsNavigator', twoPanelsSeparators)

  const getVisibleNavigator = (): boolean => !(localStorage.getItem('componentNavigator') === 'hidden')
  const navigatorState = createNavigatorState(
    'component-navigator',
    showNavigator || getVisibleNavigator(),
    $viewportStore.compact,
    (visible) => {
      if (visible) localStorage.removeItem('componentNavigator')
      else localStorage.setItem('componentNavigator', 'hidden')
    }
  )
  const visibleNavigator = navigatorState.visible
  const navigatorOverlay = navigatorState.overlay
  onDestroy(() => {
    void navigatorState.setAvailable(false).catch(Analytics.handleError)
  })
  let floatNavigator = false
  $: void navigatorState.setLayout($viewportStore.compact, floatNavigator).catch(Analytics.handleError)

  const toggleNavigator = (event?: Event): void => {
    void navigatorState
      .toggle(
        event?.currentTarget instanceof HTMLElement
          ? event.currentTarget
          : document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null
      )
      .catch(Analytics.handleError)
  }
</script>

<div
  class="hulyComponent-content__container columns relative"
  use:resizeObserver={(element) => {
    floatNavigator = element.clientWidth < FLOAT_LIMIT
  }}
>
  {#if $visibleNavigator}
    {#if floatNavigator && !$viewportStore.compact}
      <!-- svelte-ignore a11y-click-events-have-key-events -->
      <!-- svelte-ignore a11y-no-static-element-interactions -->
      <div class="cover" class:mobile={$deviceInfo.isMobile} on:click={toggleNavigator} />
    {/if}
    <NavigationPanel overlay={$viewportStore.compact || $navigatorOverlay} label={navigationComponentLabel}>
      <div
        class="antiPanel-navigator {$deviceInfo.navigator.direction === 'horizontal' ? 'portrait' : 'landscape'} second"
        class:float={floatNavigator && !$viewportStore.compact}
        class:inner={!$viewportStore.compact && !$deviceInfo.navigator.float}
        class:fly={!$viewportStore.compact && $deviceInfo.navigator.float}
      >
        <div class="hulyComponent-content__column">
          <Header adaptive="disabled">
            <Breadcrumb icon={navigationComponentIcon} label={navigationComponentLabel} size="large" isCurrent />
            <svelte:fragment slot="actions">
              {#if createComponent}
                <Button
                  icon={IconAdd}
                  kind="icon"
                  showTooltip={navigationComponentProps?.createLabel !== undefined
                    ? { label: navigationComponentProps.createLabel }
                    : undefined}
                  on:click={() => {
                    showCreateDialog()
                  }}
                />
              {/if}
            </svelte:fragment>
          </Header>
          <Component
            is={navigationComponent}
            props={{
              ...navigationComponentProps,
              query: spaceQuery
            }}
            on:select={onSelected}
          />
        </div>
        {#if !$viewportStore.compact && !($deviceInfo.isMobile && $deviceInfo.isPortrait && $deviceInfo.minWidth)}
          <Separator
            name="parentsNavigator"
            float={floatNavigator ? 'navigator' : true}
            index={0}
            color="var(--theme-divider-color)"
          />
        {/if}
      </div>
    </NavigationPanel>
    {#if !$viewportStore.compact}
      <Separator name="parentsNavigator" float={floatNavigator} index={0} color="var(--theme-divider-color)" />
    {/if}
  {/if}
  <div class="hulyComponent-content__column">
    <Header adaptive="disabled">
      <svelte:fragment slot="beforeTitle">
        {#if $viewportStore.compact}
          <Button label={navigationComponentLabel} icon={IconMenuOpen} height="44px" on:click={toggleNavigator} />
        {:else}
          <ButtonIcon
            icon={$visibleNavigator ? IconMenuClose : IconMenuOpen}
            kind="tertiary"
            size="small"
            pressed={!$visibleNavigator}
            on:click={toggleNavigator}
            tooltip={{ label: $visibleNavigator ? workbench.string.HideMenu : workbench.string.ShowMenu }}
          />
        {/if}
      </svelte:fragment>

      <Breadcrumb icon={mainComponentIcon} label={mainComponentLabel} size="large" isCurrent />
      <svelte:fragment slot="actions">
        {#if mainHeaderComponent}
          <Component
            is={mainHeaderComponent}
            props={{
              query: resultQuery,
              space
            }}
          />
        {/if}
      </svelte:fragment>
    </Header>
    <Component
      is={mainComponent}
      props={{
        ...(mainComponentProps ?? {}),
        query: resultQuery,
        totalQuery: resultQuery
      }}
    />
  </div>
</div>

<style lang="scss">
  .cover {
    position: fixed;
    display: block;
    top: 0;
    left: 0;
    width: 100vw;
    height: 100vh;
    z-index: 10;

    &.mobile {
      background-color: var(--theme-overlay-color);
    }
  }
</style>
