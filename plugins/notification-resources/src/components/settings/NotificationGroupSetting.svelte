<!--
// Copyright © 2023 Hardcore Engineering Inc.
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
  import core, { IdMap, Ref, toIdMap } from '@hcengineering/core'
  import {
    NotificationType,
    NotificationProvider,
    NotificationGroup,
    NotificationTypeSetting,
    NotificationProviderDefaults,
    NotificationProviderSetting,
    WorkspaceNotificationTypeSetting,
    findWorkspaceNotificationTypeSetting,
    getWorkspaceNotificationTypeSettingId,
    resolveNotificationTypeEnabled
  } from '@hcengineering/notification'
  import { getResource, IntlString, setPlatformStatus, unknownError } from '@hcengineering/platform'
  import { getClient, MessageBox } from '@hcengineering/presentation'
  import { Button, Grid, Label, ModernToggle, showPopup } from '@hcengineering/ui'

  import notification from '../../plugin'
  import { providersSettings } from '../../utils'
  import { resetNotificationOverrides } from './reset-notification-overrides'

  export let group: Ref<NotificationGroup>
  export let settings: Map<Ref<NotificationType>, NotificationTypeSetting[]>
  export let workspaceSettings: Map<Ref<NotificationType>, WorkspaceNotificationTypeSetting[]> = new Map()
  // When true, the matrix edits workspace-wide defaults instead of the current user's settings
  export let workspaceMode: boolean = false
  export let resetting: boolean = false

  let changedOnly = false

  const client = getClient()

  const providers: NotificationProvider[] = client
    .getModel()
    .findAllSync(notification.class.NotificationProvider, {})
    .sort((provider1, provider2) => provider1.order - provider2.order)
  const providerDefaults: NotificationProviderDefaults[] = client
    .getModel()
    .findAllSync(notification.class.NotificationProviderDefaults, {})
  const providersMap: IdMap<NotificationProvider> = toIdMap(providers)

  $: types = client.getModel().findAllSync(notification.class.NotificationType, { group })
  $: typesMap = toIdMap(types)
  $: groupOverrides = types.flatMap((type) => settings.get(type._id) ?? [])

  function getStatus(
    settings: Map<Ref<NotificationType>, NotificationTypeSetting[]>,
    workspaceSettings: Map<Ref<NotificationType>, WorkspaceNotificationTypeSetting[]>,
    workspaceMode: boolean,
    type: Ref<NotificationType>,
    provider: Ref<NotificationProvider>
  ): boolean {
    const prov = providersMap.get(provider)
    if (prov === undefined) return false
    const typeValue = typesMap.get(type)
    if (typeValue === undefined) return false
    const userSetting = workspaceMode ? undefined : getTypeSetting(settings, type, provider)
    const workspaceSetting = getWorkspaceSetting(workspaceSettings, type, provider)
    return resolveNotificationTypeEnabled(typeValue, provider, userSetting, workspaceSetting, providerDefaults)
  }

  function getPersonalCell(
    settings: Map<Ref<NotificationType>, NotificationTypeSetting[]>,
    workspaceSettings: Map<Ref<NotificationType>, WorkspaceNotificationTypeSetting[]>,
    type: NotificationType,
    provider: Ref<NotificationProvider>
  ): { changed: boolean, source: IntlString, resetLabel: IntlString } {
    const personal = getTypeSetting(settings, type._id, provider)
    const workspace = getWorkspaceSetting(workspaceSettings, type._id, provider)
    const inherited = resolveNotificationTypeEnabled(type, provider, undefined, workspace, providerDefaults)
    const changed = personal !== undefined && personal.enabled !== inherited
    const source = changed
      ? notification.string.Personal
      : workspace !== undefined
        ? notification.string.WorkspaceDefault
        : notification.string.ModelDefault
    const resetLabel =
      workspace === undefined ? notification.string.ResetNotificationGroup : notification.string.ResetToWorkspaceDefault
    return { changed, source, resetLabel }
  }

  async function resetOverrides(overrides: NotificationTypeSetting[]): Promise<void> {
    if (resetting || workspaceMode || overrides.length === 0) return
    resetting = true
    try {
      await resetNotificationOverrides(client, overrides)
    } finally {
      resetting = false
    }
  }

  function confirmGroupReset(): void {
    const selectedGroup = group
    showPopup(MessageBox, {
      label: notification.string.ResetNotificationGroup,
      message: notification.string.ResetNotificationGroupConfirmation,
      action: async () => {
        if (group === selectedGroup) await resetOverrides(groupOverrides)
      }
    })
  }

  async function onToggle(
    typeId: Ref<NotificationType>,
    providerId: Ref<NotificationProvider>,
    value: boolean
  ): Promise<void> {
    const provider = providersMap.get(providerId)
    if (provider === undefined) return
    if (workspaceMode) {
      await updateWorkspaceSetting(typeId, providerId, value)
    } else {
      await updateUserSetting(typeId, providerId, value)
    }
    if (value && provider?.depends !== undefined) {
      const current = getStatus(settings, workspaceSettings, workspaceMode, typeId, provider.depends)
      if (!current) {
        await onToggle(typeId, provider.depends, true)
      }
    } else if (!value) {
      const dependents = providers.filter(({ depends }) => depends === providerId)
      for (const dependent of dependents) {
        await onToggle(typeId, dependent._id, false)
      }
    }
  }

  async function updateUserSetting(
    typeId: Ref<NotificationType>,
    providerId: Ref<NotificationProvider>,
    value: boolean
  ): Promise<void> {
    const currentSetting = getTypeSetting(settings, typeId, providerId)
    if (currentSetting === undefined) {
      await client.createDoc(notification.class.NotificationTypeSetting, core.space.Workspace, {
        attachedTo: providerId,
        type: typeId,
        enabled: value
      })
    } else {
      await client.update(currentSetting, {
        enabled: value
      })
    }
  }

  async function updateWorkspaceSetting(
    typeId: Ref<NotificationType>,
    providerId: Ref<NotificationProvider>,
    value: boolean
  ): Promise<void> {
    const current = getWorkspaceSetting(workspaceSettings, typeId, providerId)
    if (current !== undefined) {
      await client.update(current, { enabled: value })
      return
    }
    // One document per provider and type: a deterministic id makes a concurrent second create fail
    // instead of adding a duplicate, in which case the document created meanwhile is updated.
    const id = getWorkspaceNotificationTypeSettingId(providerId, typeId)
    try {
      await client.createDoc(
        notification.class.WorkspaceNotificationTypeSetting,
        core.space.Workspace,
        { attachedTo: providerId, type: typeId, enabled: value },
        id
      )
    } catch (err: any) {
      const existing = await client.findOne(notification.class.WorkspaceNotificationTypeSetting, { _id: id })
      if (existing === undefined) throw err
      await client.update(existing, { enabled: value })
    }
  }

  function getTypeSetting(
    map: Map<Ref<NotificationType>, NotificationTypeSetting[]>,
    type: Ref<NotificationType>,
    provider: Ref<NotificationProvider>
  ): NotificationTypeSetting | undefined {
    const typeMap = map.get(type)
    if (typeMap === undefined) return
    return typeMap.find((p) => p.attachedTo === provider)
  }

  function getWorkspaceSetting(
    map: Map<Ref<NotificationType>, WorkspaceNotificationTypeSetting[]>,
    type: Ref<NotificationType>,
    provider: Ref<NotificationProvider>
  ): WorkspaceNotificationTypeSetting | undefined {
    return findWorkspaceNotificationTypeSetting(map.get(type) ?? [], provider, type)
  }

  const isNotificationType = (type: NotificationType): type is NotificationType => {
    return type._class === notification.class.NotificationType
  }

  function getLabel(type: NotificationType): IntlString {
    if (isNotificationType(type) && type.attachedToClass !== undefined) {
      return notification.string.AddedRemoved
    }

    return notification.string.Change
  }

  function isIgnored(type: Ref<NotificationType>, provider: NotificationProvider): boolean {
    const ignored = providerDefaults.some((it) => provider._id === it.provider && it.ignoredTypes.includes(type))

    if (ignored) return true

    if (provider.ignoreAll === true) {
      return !providerDefaults.some(
        (it) => provider._id === it.provider && it.excludeIgnore !== undefined && it.excludeIgnore.includes(type)
      )
    }

    return false
  }

  async function getFilteredProviders(
    providers: NotificationProvider[],
    types: NotificationType[],
    providersSettings: NotificationProviderSetting[],
    workspaceMode: boolean
  ): Promise<NotificationProvider[]> {
    const result: NotificationProvider[] = []

    for (const provider of providers) {
      // Personal provider settings do not restrict the workspace defaults matrix
      if (!workspaceMode) {
        const providerSetting = providersSettings.find((p) => p.attachedTo === provider._id)

        if (providerSetting !== undefined && !providerSetting.enabled) continue
        if (providerSetting === undefined && !provider.defaultEnabled) continue
      }

      if (provider.isAvailableFn !== undefined) {
        const isAvailableFn = await getResource(provider.isAvailableFn)
        if (!isAvailableFn()) continue
      }

      if (provider.ignoreAll === true) {
        const ignoreExcluded = providerDefaults
          .map((it) => (provider._id === it.provider && it.excludeIgnore !== undefined ? it.excludeIgnore : []))
          .flat()

        const included = types.some((type) => ignoreExcluded.includes(type._id))
        if (!included) continue
      }

      result.push(provider)
    }

    return result
  }

  let filteredProviders: NotificationProvider[] = []
  let filterRequest = 0

  onDestroy(() => {
    filterRequest++
  })

  async function refreshProviders(
    types: NotificationType[],
    settings: NotificationProviderSetting[],
    workspace: boolean
  ): Promise<void> {
    const request = ++filterRequest
    try {
      const result = await getFilteredProviders(providers, types, settings, workspace)
      if (request === filterRequest) filteredProviders = result
    } catch (error) {
      if (request === filterRequest) await setPlatformStatus(unknownError(error))
    }
  }

  $: void refreshProviders(types, $providersSettings, workspaceMode)
  $: displayedTypes =
    changedOnly && !workspaceMode
      ? types.filter((type) =>
          filteredProviders.some(
            (provider) =>
              !isIgnored(type._id, provider) && getPersonalCell(settings, workspaceSettings, type, provider._id).changed
          )
        )
      : types
  $: column = filteredProviders.length + 1
</script>

<div class="container">
  {#if !workspaceMode}
    <div class="matrix-toolbar">
      <ModernToggle
        size="small"
        label={notification.string.OnlyChangedNotifications}
        checked={changedOnly}
        on:change={() => (changedOnly = !changedOnly)}
      />
      {#if groupOverrides.length > 0}
        <Button label={notification.string.ResetNotificationGroup} disabled={resetting} on:click={confirmGroupReset} />
      {/if}
    </div>
  {/if}
  <div class="matrix">
    <Grid {column} columnGap={workspaceMode ? 5 : 1.5} rowGap={1.5}>
      {#each displayedTypes as type (type._id)}
        <div class="event-label">
          {#if type.generated}
            <Label label={getLabel(type)} />:
          {/if}
          <Label label={type.label} />
        </div>
        {#each filteredProviders as provider (provider._id)}
          {#if !isIgnored(type._id, provider)}
            {@const status = getStatus(settings, workspaceSettings, workspaceMode, type._id, provider._id)}
            {@const cell = getPersonalCell(settings, workspaceSettings, type, provider._id)}
            <div class="toggle">
              <ModernToggle
                size="small"
                label={provider.label}
                checked={status}
                disabled={resetting}
                on:change={() => onToggle(type._id, provider._id, !status)}
              />
              {#if !workspaceMode}
                <div class="source">
                  <Label label={cell.source} />
                </div>
                {#if cell.changed}
                  <Button
                    size="small"
                    label={cell.resetLabel}
                    disabled={resetting}
                    on:click={() =>
                      resetOverrides(
                        (settings.get(type._id) ?? []).filter(({ attachedTo }) => attachedTo === provider._id)
                      )}
                  />
                {/if}
              {/if}
            </div>
          {:else}
            <div />
          {/if}
        {/each}
      {/each}
    </Grid>
  </div>
</div>

<style lang="scss">
  .container {
    max-width: 100%;
  }

  .matrix-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--spacing-2);
    margin-bottom: var(--spacing-3);
  }

  .matrix {
    overflow-x: auto;
  }

  .event-label {
    min-width: 6rem;
  }

  .toggle {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--spacing-1);
  }

  .source {
    color: var(--theme-darker-color);
    font-size: var(--font-small-size);
  }
</style>
