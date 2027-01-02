<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { createEventDispatcher, onDestroy, onMount } from 'svelte'
  import { formatName } from '@hcengineering/contact'
  import { myEmployeeStore } from '@hcengineering/contact-resources'
  import { getCurrentAccount } from '@hcengineering/core'
  import { createQuery, getClient } from '@hcengineering/presentation'
  import setting from '@hcengineering/setting'
  import { Button, Icon, Label, location, showPopup } from '@hcengineering/ui'
  import type { PopupResult } from '@hcengineering/ui'
  import type { ComponentType } from 'svelte'
  import { WidgetType } from '@hcengineering/workbench'
  import type { Application, Widget, WidgetPreference } from '@hcengineering/workbench'
  import { applicationLocation, followApplication } from '../mobile-navigation'
  import workbench from '../plugin'
  import { openWidget, sidebarStore } from '../sidebar'
  import { isAllowedToRole, workspacesStore } from '../utils'
  import AccountPopup from './AccountPopup.svelte'
  import AppSwitcher from './AppSwitcher.svelte'
  import SelectWorkspaceMenu from './SelectWorkspaceMenu.svelte'
  import HelpAndSupport from './HelpAndSupport.svelte'
  import AddWidgetsPopup from './sidebar/widgets/AddWidgetsPopup.svelte'
  import WorkbenchTabs from './WorkbenchTabs.svelte'

  export let applications: Application[]
  export let customizableApplications: Application[] = applications
  export let activeAlias: string
  export let workspace: string

  let title: HTMLHeadingElement
  onMount(() => title.focus({ preventScroll: true }))

  let child: PopupResult | undefined
  onDestroy(() => child?.close())

  function open(event: MouseEvent, component: ComponentType, props: Record<string, unknown> = {}): void {
    const trigger = event.currentTarget
    child = showPopup(component, props, 'top', () => {
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
    })
  }

  const dispatch = createEventDispatcher<{ close: void }>()
  function close(): void {
    dispatch('close')
  }

  const widgets = getClient()
    .getModel()
    .findAllSync<Widget>(workbench.class.Widget, {})
    .filter((widget) => isAllowedToRole(widget.accessLevel, getCurrentAccount()))
  const preferencesQuery = createQuery()
  let preferences: WidgetPreference[] = []
  preferencesQuery.query(workbench.class.WidgetPreference, {}, (result) => {
    preferences = result
  })
  $: availableWidgets = widgets.filter(
    (widget) =>
      widget.type === WidgetType.Fixed ||
      (widget.type === WidgetType.Flexible && $sidebarStore.widgetsState.has(widget._id)) ||
      (widget.type === WidgetType.Configurable &&
        preferences.some((preference) => preference.attachedTo === widget._id && preference.enabled))
  )
  $: workspaceName = $workspacesStore.find((item) => item.url === workspace)?.name ?? workspace
</script>

<div class="antiPopup more-content" role="dialog" aria-labelledby="compact-more-title">
  <h2 id="compact-more-title" bind:this={title} tabindex="-1"><Label label={workbench.string.MobileMore} /></h2>
  <section class="workspace-card">
    <strong>{workspaceName}</strong>
    <Button
      label={workbench.string.SwitchWorkspace}
      height="44px"
      on:click={(event) => open(event, SelectWorkspaceMenu)}
    />
  </section>
  <section class="workspace-card">
    {#if $myEmployeeStore}<strong>{formatName($myEmployeeStore.name)}</strong>{/if}
    <Button label={workbench.string.Account} height="44px" on:click={(event) => open(event, AccountPopup)} />
  </section>
  <section>
    <h2><Label label={workbench.string.Applications} /></h2>
    <div class="applications">
      {#each applications as app (app._id)}
        <a
          href={applicationLocation(app.alias, $location)}
          aria-current={activeAlias === app.alias ? 'page' : undefined}
          on:click={(event) => followApplication(event, app.alias)}
        >
          <Icon icon={app.icon} size="medium" /><Label label={app.label} />
        </a>
      {/each}
    </div>
    <Button
      label={setting.string.Customize}
      height="44px"
      on:click={(event) => open(event, AppSwitcher, { apps: customizableApplications })}
    />
  </section>
  <section>
    <h2><Label label={workbench.string.Widget} /></h2>
    <div class="applications">
      {#each availableWidgets as widget (widget._id)}
        <button
          type="button"
          on:click={() => {
            close()
            openWidget(widget, $sidebarStore.widgetsState.get(widget._id)?.data, { active: true, openedByUser: true })
          }}
        >
          <Icon icon={widget.icon} size="medium" /><Label label={widget.label} />
        </button>
      {/each}
    </div>
    <Button
      label={workbench.string.ConfigureWidgets}
      height="44px"
      on:click={(event) => open(event, AddWidgetsPopup, { widgets })}
    />
  </section>
  <section class="tools">
    <Button
      label={workbench.string.Tabs}
      height="44px"
      on:click={(event) => open(event, WorkbenchTabs, { popup: true })}
    />
    <Button label={workbench.string.HelpAndSupport} height="44px" on:click={(event) => open(event, HelpAndSupport)} />
    <Button label={workbench.string.HideMenu} height="44px" on:click={close} />
  </section>
</div>

<style lang="scss">
  .more-content {
    display: flex;
    flex-direction: column;
    gap: 24px;
    padding: 4px;
    min-width: 0;
    width: min(100%, 32rem);
    max-height: 100%;
    overflow-y: auto;
    box-sizing: border-box;
  }
  section {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }
  h2 {
    margin: 0;
    font-size: 16px;
    line-height: 24px;
  }
  .workspace-card {
    overflow-wrap: anywhere;
    padding: 16px;
    border: 1px solid var(--global-ui-BorderColor);
    border-radius: 8px;
  }
  .applications {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
    gap: 8px;
  }
  a,
  button {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 44px;
    min-height: 48px;
    padding: 12px;
    border: 1px solid var(--global-ui-BorderColor);
    border-radius: 8px;
    background: var(--global-surface-02-BackgroundColor);
    color: var(--global-primary-TextColor);
    font: inherit;
    text-decoration: none;
    overflow-wrap: anywhere;
    text-align: start;
    cursor: pointer;
  }
  [aria-current='page'] {
    color: var(--global-accent-TextColor);
  }
  a:focus-visible,
  button:focus-visible {
    outline: 2px solid var(--global-focus-BorderColor);
  }
  .tools :global(button) {
    min-height: 44px;
    min-width: 44px;
    white-space: normal;
  }
</style>
