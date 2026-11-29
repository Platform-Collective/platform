<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { formatName } from '@hcengineering/contact'
  import { myEmployeeStore } from '@hcengineering/contact-resources'
  import { getCurrentAccount } from '@hcengineering/core'
  import { createQuery, getClient } from '@hcengineering/presentation'
  import view from '@hcengineering/view'
  import setting from '@hcengineering/setting'
  import { Button, Icon, Label, location, showPopup } from '@hcengineering/ui'
  import Clock from '@hcengineering/ui/src/components/internal/Clock.svelte'
  import RootBarExtensionTarget from '@hcengineering/ui/src/components/internal/RootBarExtensionTarget.svelte'
  import SettingsPopup from '@hcengineering/ui/src/components/internal/SettingsPopup.svelte'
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

<div class="more-content">
  <section class="workspace-card">
    <strong>{workspaceName}</strong>
    <Button
      label={workbench.string.SwitchWorkspace}
      height="44px"
      on:click={() => showPopup(SelectWorkspaceMenu, {}, 'top')}
    />
  </section>
  <section class="workspace-card">
    {#if $myEmployeeStore}<strong>{formatName($myEmployeeStore.name)}</strong>{/if}
    <Button label={workbench.string.Account} height="44px" on:click={() => showPopup(AccountPopup, {}, 'top')} />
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
      on:click={() => showPopup(AppSwitcher, { apps: customizableApplications }, 'top')}
    />
  </section>
  <section>
    <h2><Label label={workbench.string.Widget} /></h2>
    <div class="applications">
      {#each availableWidgets as widget (widget._id)}
        <button
          type="button"
          on:click={() =>
            openWidget(widget, $sidebarStore.widgetsState.get(widget._id)?.data, { active: true, openedByUser: true })}
        >
          <Icon icon={widget.icon} size="medium" /><Label label={widget.label} />
        </button>
      {/each}
    </div>
    <Button
      label={workbench.string.ConfigureWidgets}
      height="44px"
      on:click={() => showPopup(AddWidgetsPopup, { widgets }, 'top')}
    />
  </section>
  <section class="tools">
    <h2><Label label={workbench.string.WorkspaceClock} /></h2>
    <Clock />
    <Button label={setting.string.Settings} height="44px" on:click={() => showPopup(SettingsPopup, {}, 'top')} />
    <Button
      label={workbench.string.Tabs}
      height="44px"
      on:click={() => showPopup(WorkbenchTabs, { popup: true }, 'top')}
    />
    <Button
      label={workbench.string.HelpAndSupport}
      height="44px"
      on:click={() => showPopup(HelpAndSupport, {}, 'top')}
    />
    <RootBarExtensionTarget position="left" exclude={[workbench.component.WorkbenchTabs]} />
    <RootBarExtensionTarget position="right" exclude={[view.component.SearchSelector]} />
  </section>
</div>

<style lang="scss">
  .more-content {
    display: flex;
    flex-direction: column;
    gap: 24px;
    padding: 4px;
    min-width: 0;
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
