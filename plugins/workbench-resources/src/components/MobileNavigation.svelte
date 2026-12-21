<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { inboxId } from '@hcengineering/inbox'
  import { notificationId } from '@hcengineering/notification'
  import { Analytics } from '@hcengineering/analytics'
  import { translateCB } from '@hcengineering/platform'
  import type { Application } from '@hcengineering/workbench'
  import {
    Icon,
    IconMoreH,
    IconSearch,
    Label,
    languageStore,
    location,
    openOverlay,
    overlayStore,
    showPopup
  } from '@hcengineering/ui'
  import view from '@hcengineering/view'
  import workbench from '../plugin'
  import { applicationLocation, followApplication } from '../mobile-navigation'

  export let owner: object
  export let applications: Application[]
  export let activeAlias: string
  export let unread: number
  export let inputFocused: boolean
  export let concealed = false

  let navigationHeight = 56
  let navigationLabel = ''
  $: translateCB(workbench.string.Navigation, {}, $languageStore, (value) => {
    navigationLabel = value
  })
  $: issues = applications.find((app) => app.alias === 'tracker')
  $: inbox = applications.find((app) => app.alias === inboxId || app.alias === notificationId)
  $: moreActive = $overlayStore === 'more' || (activeAlias !== issues?.alias && activeAlias !== inbox?.alias)

  function more(event: MouseEvent): void {
    void openOverlay('more', event.currentTarget as HTMLElement, undefined, owner).catch(Analytics.handleError)
  }
</script>

{#if !inputFocused}
  <nav
    aria-label={navigationLabel}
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
            {#if index === 1 && unread > 0}<span class="badge">{unread}</span>{/if}
          </span>
          <Label label={index === 0 ? workbench.string.Issues : app.label} />
        </a>
      {:else}
        <span class="unavailable" />
      {/if}
    {/each}
    <button type="button" on:click={() => showPopup(view.component.ActionsPopup, {}, 'top')}>
      <Icon icon={IconSearch} size="medium" /><Label label={workbench.string.Search} />
    </button>
    <button
      type="button"
      aria-current={moreActive ? 'page' : undefined}
      aria-expanded={$overlayStore === 'more'}
      on:click={more}
    >
      <Icon icon={IconMoreH} size="medium" /><Label label={workbench.string.MobileMore} />
    </button>
  </nav>
{/if}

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
    overflow-wrap: anywhere;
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
    top: -6px;
    left: 12px;
    min-width: 16px;
    padding: 0 3px;
    border-radius: 8px;
    color: var(--button-primary-LabelColor, white);
    background: var(--button-primary-BackgroundColor);
    font-size: 11px;
    line-height: 16px;
  }
</style>
