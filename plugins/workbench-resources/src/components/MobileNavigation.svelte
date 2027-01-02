<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { createEventDispatcher } from 'svelte'
  import { translateCB } from '@hcengineering/platform'
  import type { Application } from '@hcengineering/workbench'
  import ui, { Icon, IconMoreH, IconSearch, languageStore, location } from '@hcengineering/ui'
  import workbench from '../plugin'
  import MobileNavigationLabel from './MobileNavigationLabel.svelte'
  import { applicationLocation, followApplication } from '../mobile-navigation'

  export let issues: Application | undefined
  export let inbox: Application | undefined
  export let activeAlias: string
  export let unread: boolean
  export let moreOpen: boolean
  export let hidden: boolean
  export let concealed = false

  let navigationHeight = 56

  const dispatch = createEventDispatcher<{ more: MouseEvent, search: MouseEvent }>()

  let navigationLabel = ''
  $: translateCB(workbench.string.Navigation, {}, $languageStore, (value) => {
    navigationLabel = value
  })
  $: moreActive = moreOpen || (activeAlias !== issues?.alias && activeAlias !== inbox?.alias)
</script>

<nav
  aria-label={navigationLabel}
  {hidden}
  class:concealed
  aria-hidden={concealed || undefined}
  inert={concealed}
  bind:offsetHeight={navigationHeight}
  style:--navigation-height={`${navigationHeight}px`}
>
  {#each [issues, inbox] as app, index (index)}
    {#if app !== undefined}
      <a
        href={applicationLocation(app.alias, $location)}
        aria-current={!moreActive && activeAlias === app.alias ? 'page' : undefined}
        on:click={(event) => followApplication(event, app.alias)}
      >
        <span class="icon"
          ><Icon icon={app.icon} size="medium" />
          {#if index === 1 && unread}<span class="badge" aria-hidden="true" />{/if}
        </span>
        <MobileNavigationLabel label={index === 0 ? workbench.string.Issues : app.label} />
      </a>
    {:else}
      <span class="unavailable" />
    {/if}
  {/each}
  <button type="button" on:click={(event) => dispatch('search', event)}>
    <Icon icon={IconSearch} size="medium" /><MobileNavigationLabel label={ui.string.Search} />
  </button>
  <button
    type="button"
    aria-current={moreActive ? 'page' : undefined}
    aria-expanded={moreOpen}
    on:click={(event) => dispatch('more', event)}
  >
    <Icon icon={IconMoreH} size="medium" /><MobileNavigationLabel label={workbench.string.MobileMore} />
  </button>
</nav>

<style lang="scss">
  nav {
    transition: margin-bottom 0.2s ease-out;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    flex-shrink: 0;
    width: 100%;
    border-top: 1px solid var(--global-ui-BorderColor);
    background: var(--global-surface-01-BackgroundColor);
  }
  nav.concealed {
    margin-bottom: calc(-1 * var(--navigation-height, 56px));
    visibility: hidden;
    transition:
      margin-bottom 0.2s ease-out,
      visibility 0s 0.2s;
  }
  @media (prefers-reduced-motion: reduce) {
    nav,
    nav.concealed {
      transition: none;
    }
  }
  nav[hidden] {
    display: none;
  }
  a,
  button,
  .unavailable {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    min-width: 44px;
    min-height: 56px;
    padding: 6px 2px;
    border: 0;
    background: transparent;
    color: var(--global-secondary-TextColor);
    font: inherit;
    font-size: 12px;
    line-height: 16px;
    text-decoration: none;
    cursor: pointer;
  }
  [aria-current='page'] {
    color: var(--global-accent-TextColor);
    font-weight: 600;
  }
  a:focus-visible,
  button:focus-visible {
    outline: 2px solid var(--global-focus-BorderColor);
    outline-offset: -2px;
  }
  .icon {
    position: relative;
  }
  .badge {
    position: absolute;
    top: 0;
    left: 12px;
    width: 7px;
    height: 7px;
    border-radius: 8px;
    background: var(--button-primary-BackgroundColor);
  }
</style>
