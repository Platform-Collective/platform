<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import communication from '@hcengineering/communication'
  import core, {
    AccountRole,
    generateId,
    getCurrentAccount,
    type ModulePermissionGroup,
    type Ref
  } from '@hcengineering/core'
  import { getMetadata } from '@hcengineering/platform'
  import { createQuery, getClient } from '@hcengineering/presentation'
  import { Button, DropdownLabelsIntl, type DropdownIntlItem, Label } from '@hcengineering/ui'
  import { tick } from 'svelte'
  import workbench, { type Application, type WorkspaceNavigation } from '@hcengineering/workbench'
  import {
    applicationGroup,
    moveApplication,
    orderedApplications
  } from '@hcengineering/workbench-resources/src/application-order'
  import { canSelectStartApplication } from '@hcengineering/workbench-resources/src/workspace-navigation'
  import setting from '../plugin'
  import SettingsRow from './SettingsRow.svelte'

  async function restoreMoveFocus(focusedButton: HTMLButtonElement | undefined): Promise<void> {
    if (focusedButton === undefined) return
    await tick()
    if (
      !focusedButton.isConnected ||
      (document.activeElement !== document.body && document.activeElement !== focusedButton)
    ) {
      return
    }
    if (!focusedButton.matches(':disabled')) {
      focusedButton.focus()
    } else {
      const opposite = focusedButton.dataset.id === 'move-down' ? 'up' : 'down'
      focusedButton.parentElement?.querySelector<HTMLButtonElement>(`[data-id="move-${opposite}"]:enabled`)?.focus()
    }
  }

  const client = getClient()
  const account = getCurrentAccount()
  const owner = account.role === AccountRole.Owner
  const sidebarInboxAlias = getMetadata(communication.metadata.Enabled) === true ? 'inbox' : 'notification'
  const excludedApps = getMetadata(workbench.metadata.ExcludedApplications) ?? []
  const startApps = client
    .getModel()
    .findAllSync(workbench.class.Application, { _id: { $nin: excludedApps } })
    .filter((app) => canSelectStartApplication(app, account))
  const apps = startApps.filter((app) => !app.hidden)
  const defaultId = '-1'
  let navigation: WorkspaceNavigation | undefined
  let orderList: HTMLOListElement | undefined
  let loaded = false
  let busy = false
  let saveError = false
  let selectorRevision = 0
  let disabledApps = new Set<Ref<Application>>()
  let permissionsLoaded = false

  const permissionsQuery = createQuery()
  permissionsQuery.query(core.class.ModulePermissionGroup, {}, (res) => {
    const groups = res as ModulePermissionGroup[]
    disabledApps = new Set(
      groups
        .filter((group) => group.role === account.role && group.enabled === false)
        .map((group) => group.application as Ref<Application>)
    )
    permissionsLoaded = true
  })

  const navigationQuery = createQuery()
  navigationQuery.query(
    workbench.class.WorkspaceNavigation,
    { _id: workbench.ids.WorkspaceNavigation },
    async (res) => {
      // A live update can reorder the rows after the save has returned.
      const active = orderList?.ownerDocument.activeElement
      const focusedButton =
        active != null && active instanceof HTMLButtonElement && orderList?.contains(active) === true
          ? active
          : undefined
      navigation = res[0]
      loaded = true
      await restoreMoveFocus(focusedButton)
    },
    { limit: 1 }
  )

  $: editingDisabled = !loaded || busy
  $: orderedApps = orderedApplications(apps, navigation?.order ?? undefined)
  $: selectableApps = startApps.filter(
    (app) => (!app.hidden || app.alias === sidebarInboxAlias) && !disabledApps.has(app._id)
  )
  $: items = [
    { id: defaultId, label: setting.string.WorkspaceNavigationDefault },
    ...selectableApps.map((app) => ({ id: app._id, label: app.label }))
  ] satisfies DropdownIntlItem[]
  $: selected = navigation?.startApplication ?? defaultId
  $: selectedLabel = startApps.find((app) => app._id === selected)?.label ?? setting.string.StartApplication

  interface NavigationValues {
    startApplication: Ref<Application> | null
    order: Array<Ref<Application>> | null
  }

  async function save(values: NavigationValues): Promise<void> {
    if (!owner || !loaded || busy) return
    const current = navigation
    busy = true
    saveError = false
    try {
      const filter = { _id: workbench.ids.WorkspaceNavigation }
      const change = client.apply('workspace-navigation')
      const revision = generateId()
      if (current === undefined) {
        change.notMatch(workbench.class.WorkspaceNavigation, filter)
        await change.createDoc(
          workbench.class.WorkspaceNavigation,
          core.space.Workspace,
          { ...values, revision },
          workbench.ids.WorkspaceNavigation
        )
      } else {
        change.match(workbench.class.WorkspaceNavigation, { ...filter, revision: current.revision })
        await change.update(current, { ...values, revision })
      }
      const result = await change.commit()
      navigation = await client.findOne(workbench.class.WorkspaceNavigation, filter)
      saveError = !result.result
    } catch {
      saveError = true
    } finally {
      if (saveError) selectorRevision++
      busy = false
    }
  }

  async function changeStart(event: CustomEvent<string | number | undefined>): Promise<void> {
    const id = event.detail
    if (typeof id !== 'string' || (id !== defaultId && !selectableApps.some((app) => app._id === id))) return
    await save({
      startApplication: id === defaultId ? null : (id as Ref<Application>),
      order: navigation?.order ?? null
    })
  }

  async function move(event: MouseEvent, app: Application, direction: 'up' | 'down' | 'first'): Promise<void> {
    const button = event.currentTarget
    const focusedButton = button instanceof HTMLButtonElement && document.activeElement === button ? button : undefined
    const order = moveApplication(apps, navigation?.order ?? undefined, app, direction)
    if (order === undefined) return
    await save({ startApplication: navigation?.startApplication ?? null, order })
    await restoreMoveFocus(focusedButton)
  }

  async function reset(): Promise<void> {
    await save({ startApplication: null, order: null })
  }
</script>

{#if owner}
  <SettingsRow description={setting.string.WorkspaceNavigationDescription} let:labelledBy let:describedBy>
    <details>
      <summary id={labelledBy} aria-describedby={describedBy}>
        <Label label={setting.string.WorkspaceNavigation} />
      </summary>
      <fieldset aria-labelledby={labelledBy} aria-describedby={describedBy} aria-busy={busy} disabled={editingDisabled}>
        <div class="start-setting">
          <Label label={setting.string.StartApplication} />
          {#key selectorRevision}
            <DropdownLabelsIntl
              label={selectedLabel}
              {items}
              {selected}
              disabled={editingDisabled || !permissionsLoaded}
              kind="regular"
              size="medium"
              dataId="workspace-start-application"
              withSearch
              on:selected={changeStart}
            />
          {/key}
        </div>
        <div class="order-label"><Label label={setting.string.ApplicationOrder} /></div>
        <ol bind:this={orderList}>
          {#each orderedApps as app, index (app._id)}
            {@const group = applicationGroup(app)}
            {@const firstInGroup = index === 0 || applicationGroup(orderedApps[index - 1]) !== group}
            {@const lastInGroup =
              index === orderedApps.length - 1 || applicationGroup(orderedApps[index + 1]) !== group}
            <li>
              <span class="app-label"><Label label={app.label} /></span>
              <div class="actions">
                <Button
                  label={setting.string.MoveFirst}
                  size="small"
                  disabled={editingDisabled || firstInGroup}
                  dataId="move-first"
                  on:click={(event) => void move(event, app, 'first')}
                >
                  <span class="move-app-name" slot="content"><Label label={app.label} /></span>
                </Button>
                <Button
                  label={setting.string.MoveUp}
                  size="small"
                  disabled={editingDisabled || firstInGroup}
                  dataId="move-up"
                  on:click={(event) => void move(event, app, 'up')}
                >
                  <span class="move-app-name" slot="content"><Label label={app.label} /></span>
                </Button>
                <Button
                  label={setting.string.MoveDown}
                  size="small"
                  disabled={editingDisabled || lastInGroup}
                  dataId="move-down"
                  on:click={(event) => void move(event, app, 'down')}
                >
                  <span class="move-app-name" slot="content"><Label label={app.label} /></span>
                </Button>
              </div>
            </li>
          {/each}
        </ol>
        <div>
          <Button
            label={setting.string.Reset}
            size="small"
            disabled={editingDisabled || (navigation?.startApplication == null && navigation?.order == null)}
            on:click={() => void reset()}
          />
        </div>
      </fieldset>
      {#if saveError}
        <span class="error" role="alert"><Label label={setting.string.ColorSaveFailed} /></span>
      {/if}
    </details>
  </SettingsRow>
{/if}

<style>
  details {
    max-width: 100%;
    min-width: 0;
  }

  summary {
    cursor: pointer;
  }

  fieldset {
    display: grid;
    gap: 0.75rem;
    grid-template-columns: minmax(0, 1fr);
    margin: 0.5rem 0 0;
    padding: 0;
    border: 0;
    min-width: min(32rem, 80vw);
  }

  @media (max-width: 767px) {
    details {
      width: min(32rem, 80vw);
    }

    fieldset {
      min-width: 0;
    }
  }

  .start-setting,
  .actions {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  .start-setting {
    justify-content: space-between;
    flex-wrap: wrap;
  }

  .app-label {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .order-label {
    font-weight: 500;
  }

  ol {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.5rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .actions {
    min-width: 0;
    flex-wrap: wrap;
    justify-content: flex-end;
  }

  @media (max-width: 767px) {
    li {
      flex-wrap: wrap;
    }

    .app-label {
      flex: 1 1 max-content;
      max-width: 100%;
      white-space: normal;
      overflow-wrap: anywhere;
    }

    .actions :global(button) {
      min-height: 44px;
    }
  }

  .move-app-name {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .error {
    color: var(--theme-error-color);
  }
</style>
