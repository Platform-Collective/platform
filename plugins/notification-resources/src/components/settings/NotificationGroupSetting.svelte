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
  import { getResource, IntlString } from '@hcengineering/platform'
  import { getClient } from '@hcengineering/presentation'
  import { Grid, Label, ModernToggle } from '@hcengineering/ui'

  import notification from '../../plugin'
  import { mailServiceConfigured } from '../../mail-service'
  import { providersSettings } from '../../utils'

  export let group: Ref<NotificationGroup>
  export let settings: Map<Ref<NotificationType>, NotificationTypeSetting[]>
  export let workspaceSettings: Map<Ref<NotificationType>, WorkspaceNotificationTypeSetting[]> = new Map()
  // When true, the matrix edits workspace-wide defaults instead of the current user's settings
  export let workspaceMode: boolean = false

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

  function getStatus(
    settings: Map<Ref<NotificationType>, NotificationTypeSetting[]>,
    workspaceSettings: Map<Ref<NotificationType>, WorkspaceNotificationTypeSetting[]>,
    workspaceMode: boolean,
    type: Ref<NotificationType>,
    provider: Ref<NotificationProvider>,
    mailConfigured: boolean | undefined
  ): boolean {
    const prov = providersMap.get(provider)
    if (prov === undefined) return false
    const typeValue = typesMap.get(type)
    if (typeValue === undefined) return false
    const userSetting = workspaceMode ? undefined : getTypeSetting(settings, type, provider)
    const workspaceSetting = getWorkspaceSetting(workspaceSettings, type, provider)
    return resolveNotificationTypeEnabled(
      typeValue,
      provider,
      userSetting,
      workspaceSetting,
      providerDefaults,
      mailConfigured
    )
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
      const current = getStatus(
        settings,
        workspaceSettings,
        workspaceMode,
        typeId,
        provider.depends,
        $mailServiceConfigured
      )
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

  $: void getFilteredProviders(providers, types, $providersSettings, workspaceMode).then((result) => {
    filteredProviders = result
  })

  $: column = filteredProviders.length + 1
</script>

<div class="container">
  <Grid {column} columnGap={5} rowGap={1.5}>
    {#each types as type}
      <div class="flex">
        {#if type.generated}
          <Label label={getLabel(type)} />:
        {/if}
        <Label label={type.label} />
      </div>
      {#each filteredProviders as provider (provider._id)}
        {#if !isIgnored(type._id, provider)}
          {@const status = getStatus(
            settings,
            workspaceSettings,
            workspaceMode,
            type._id,
            provider._id,
            $mailServiceConfigured
          )}
          <div class="toggle">
            <ModernToggle
              size="small"
              label={provider.label}
              checked={status}
              on:change={() => onToggle(type._id, provider._id, !status)}
            />
          </div>
        {:else}
          <div />
        {/if}
      {/each}
    {/each}
  </Grid>
</div>

<style lang="scss">
  .container {
    width: fit-content;
  }

  .toggle {
    width: fit-content;
  }
</style>
