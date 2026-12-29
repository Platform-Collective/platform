<!--
// Copyright © 2022-2024 Hardcore Engineering Inc.
// Copyright © 2026 TraceX SAS.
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
  import { AvatarType } from '@hcengineering/contact'
  import { EditableAvatar, getAccountClient } from '@hcengineering/contact-resources'
  import core, {
    type Blob as PlatformBlob,
    Configuration,
    type Ref,
    WorkspaceAccountPermission
  } from '@hcengineering/core'
  import { loginId } from '@hcengineering/login'
  import { setPlatformStatus, unknownError } from '@hcengineering/platform'
  import {
    createQuery,
    getClient,
    getCurrentWorkspaceUuid,
    getFileUrl,
    MessageBox,
    withBlobVersion,
    workspaceLogoBlobId
  } from '@hcengineering/presentation'
  import { WorkspaceSetting } from '@hcengineering/setting'
  import {
    Breadcrumb,
    Button,
    EditBox,
    getPlatformColorForText,
    Header,
    IconCheckmark,
    IconClose,
    IconEdit,
    Label,
    Loading,
    navigate,
    Scroller,
    showPopup,
    themeStore,
    Toggle
  } from '@hcengineering/ui'
  import settingsRes from '../plugin'
  import SettingsRow from './SettingsRow.svelte'
  import WorkspacePermissionEditor from './WorkspacePermissionEditor.svelte'
  import WorkspaceIdentityColor from './WorkspaceIdentityColor.svelte'
  import WorkspaceTheme from './WorkspaceTheme.svelte'
  import WorkspaceDateNotationSetting from './WorkspaceDateNotationSetting.svelte'

  let loading = true
  let isEditingName = false
  let oldName: string
  let name: string = ''
  let workspaceUrl = ''
  let passwordAgingRule: number | undefined = undefined

  const accountClient = getAccountClient()
  const disabledSet = ['\n', '<', '>', '/', '\\']

  $: editNameDisabled =
    isEditingName &&
    (name.trim().length > 40 ||
      name.trim() === oldName ||
      name.trim() === '' ||
      disabledSet.some((it) => name.includes(it)))

  // Same seed as the workspace switcher, so the fallback color matches.
  $: workspaceAvatarColor = getPlatformColorForText(getCurrentWorkspaceUuid(), $themeStore.dark)

  void loadWorkspaceName()

  async function loadWorkspaceName(): Promise<void> {
    const res = await accountClient.getWorkspaceInfo()

    workspaceUrl = res.url
    oldName = res.name
    name = oldName
    passwordAgingRule = res.passwordAgingRule ?? undefined
    loading = false
  }

  async function handleEditName(): Promise<void> {
    if (editNameDisabled) {
      return
    }

    if (isEditingName) {
      await accountClient.updateWorkspaceName(name.trim())
    }

    isEditingName = !isEditingName
  }

  function handleCancelEditName(): void {
    name = oldName
    isEditingName = false
  }

  async function handleDelete(): Promise<void> {
    showPopup(MessageBox, {
      label: settingsRes.string.DeleteWorkspace,
      message: settingsRes.string.DeleteWorkspaceConfirm,
      dangerous: true,
      action: async () => {
        await accountClient.deleteWorkspace()
        navigate({ path: [loginId] })
      }
    })
  }

  // Avatar
  let avatarEditor: EditableAvatar
  let workspaceSettings: WorkspaceSetting | undefined = undefined

  // The logo blob key never changes, so version the URL by modifiedOn to bypass the cache.
  // Absolute, because the avatar treats anything without a scheme (e.g. /files/...) as a blob id.
  function getLogoUrl(icon: Ref<PlatformBlob>, version: number): Ref<PlatformBlob> {
    const url = withBlobVersion(getFileUrl(icon), version)
    return new URL(url, window.location.origin).href as Ref<PlatformBlob>
  }

  $: workspaceLogoUrl =
    workspaceSettings?.icon != null ? getLogoUrl(workspaceSettings.icon, workspaceSettings.modifiedOn) : undefined

  const client = getClient()
  const workspaceSettingsQuery = createQuery()
  workspaceSettingsQuery.query(
    settingsRes.class.WorkspaceSetting,
    { _id: settingsRes.ids.WorkspaceSetting },
    (result) => {
      workspaceSettings = result[0]
    }
  )

  async function handleAvatarDone(): Promise<void> {
    try {
      const existing = await client.findOne(settingsRes.class.WorkspaceSetting, {
        _id: settingsRes.ids.WorkspaceSetting
      })
      const avatar = await avatarEditor.createAvatar(workspaceLogoBlobId)
      const previousIcon = existing?.icon ?? null
      // Without a new file createAvatar returns the displayed URL, not a blob id.
      const icon: NonNullable<WorkspaceSetting['icon']> | null =
        avatar.avatarType !== AvatarType.IMAGE
          ? null
          : avatar.avatar != null && avatar.avatar.includes('://')
            ? previousIcon
            : (avatar.avatar ?? null)

      // Delete the fixed-key logo before clearing the pointer, so a failed delete can be retried.
      if (previousIcon === workspaceLogoBlobId && icon === null) {
        await avatarEditor.removeAvatar(workspaceLogoBlobId)
      }

      if (existing !== undefined) {
        // Not diffUpdate: icon stays `logo`, but modifiedOn must change to bust the cache.
        await client.update(existing, { icon })
      } else {
        await client.createDoc(
          settingsRes.class.WorkspaceSetting,
          core.space.Workspace,
          { icon },
          settingsRes.ids.WorkspaceSetting
        )
      }

      if (previousIcon != null && previousIcon !== icon && previousIcon !== workspaceLogoBlobId) {
        await avatarEditor.removeAvatar(previousIcon)
      }
    } catch (err: unknown) {
      await setPlatformStatus(unknownError(err))
    }
  }

  const permissionConfigurationQuery = createQuery()
  let disablePermissionsConfiguration: Configuration | undefined = undefined
  $: arePermissionsDisabled = disablePermissionsConfiguration?.enabled ?? false

  permissionConfigurationQuery.query(
    core.class.Configuration,
    { _id: settingsRes.ids.DisablePermissionsConfiguration },
    (result) => {
      disablePermissionsConfiguration = result[0]
    }
  )

  async function changePasswordAgingRules(val: number | undefined): Promise<void> {
    passwordAgingRule = val !== undefined ? Math.max(val, 1) : undefined
    await accountClient.updatePasswordAgingRule(passwordAgingRule)
  }

  function handleTogglePermissions(): void {
    const newState = !arePermissionsDisabled
    showPopup(MessageBox, {
      label: newState ? settingsRes.string.DisablePermissions : settingsRes.string.EnablePermissions,
      message: newState
        ? settingsRes.string.DisablePermissionsConfirmation
        : settingsRes.string.EnablePermissionsConfirmation,
      dangerous: true,
      action: async () => {
        if (disablePermissionsConfiguration === undefined) {
          await client.createDoc(
            core.class.Configuration,
            core.space.Workspace,
            { enabled: newState },
            settingsRes.ids.DisablePermissionsConfiguration
          )
        } else {
          await client.update(disablePermissionsConfiguration, { enabled: newState })
        }
      }
    })
  }
</script>

<div class="hulyComponent">
  <Header adaptive="disabled">
    <Breadcrumb icon={settingsRes.icon.Setting} label={settingsRes.string.WorkspaceSettings} size="large" isCurrent />
  </Header>
  <div class="hulyComponent-content__column content">
    {#if loading}
      <div class="w-full h-full flex-col-center justify-center">
        <Loading />
      </div>
    {:else}
      <Scroller align="center" padding="var(--spacing-3)" bottomPadding="var(--spacing-3)">
        <div class="hulyComponent-content flex-col flex-gap-4">
          <SettingsRow label={settingsRes.string.WorkspaceName} description={settingsRes.string.WorkspaceNameEffect}>
            <div class="ws">
              <div class="editBox">
                <EditBox
                  bind:value={name}
                  placeholder={settingsRes.string.WorkspaceName}
                  kind="ghost-large"
                  disabled={!isEditingName}
                />
              </div>
              <Button
                icon={isEditingName ? IconCheckmark : IconEdit}
                kind="ghost"
                size="small"
                disabled={editNameDisabled}
                on:click={handleEditName}
              />
              {#if isEditingName}
                <Button icon={IconClose} kind="ghost" size="small" on:click={handleCancelEditName} />
              {/if}
            </div>
          </SettingsRow>
          <SettingsRow label={settingsRes.string.WorkspaceImage} description={settingsRes.string.WorkspaceImageEffect}>
            <EditableAvatar
              person={{
                avatarType: workspaceSettings?.icon != null ? AvatarType.IMAGE : AvatarType.COLOR,
                avatar: workspaceLogoUrl,
                avatarProps: { color: workspaceAvatarColor, colorPalette: 'platform' }
              }}
              size="medium"
              {name}
              bind:this={avatarEditor}
              on:done={handleAvatarDone}
              imageOnly
              lessCrop
            />
          </SettingsRow>
          <WorkspaceIdentityColor workspaceSetting={workspaceSettings} />
          <WorkspaceTheme workspaceSetting={workspaceSettings} />
          <WorkspaceDateNotationSetting workspaceSetting={workspaceSettings} />

          <div class="flex-col flex-gap-4 mt-6">
            <div class="title"><Label label={settingsRes.string.PasswordAgingRule} /></div>
            <div class="flex-row-center flex-gap-4">
              <Label label={settingsRes.string.PasswordAgingRuleDescription} />
              <Toggle
                on={!!passwordAgingRule}
                on:change={(e) => {
                  if (e.detail === false) {
                    void changePasswordAgingRules(undefined)
                  } else {
                    void changePasswordAgingRules(30)
                  }
                }}
              />
              {#if passwordAgingRule}
                <div class="w-32">
                  <EditBox
                    format="number"
                    minValue={1}
                    maxDigitsAfterPoint={0}
                    bind:value={passwordAgingRule}
                    disabled={!passwordAgingRule}
                    on:change={() => changePasswordAgingRules(passwordAgingRule)}
                  />
                </div>
              {/if}
            </div>
          </div>

          <div class="flex-col flex-gap-4 mt-6">
            <div class="title"><Label label={settingsRes.string.AccessControl} /></div>
            <div class="w-32">
              <Button
                kind="regular"
                label={arePermissionsDisabled
                  ? settingsRes.string.EnablePermissions
                  : settingsRes.string.DisablePermissions}
                on:click={handleTogglePermissions}
              />
            </div>
          </div>

          <WorkspacePermissionEditor
            permission={WorkspaceAccountPermission.ImportDocument}
            label={settingsRes.string.ImportDocumentPermission}
            description={settingsRes.string.ImportDocumentDescription}
            allowGuests={true}
          />

          <div class="flex-col flex-gap-4 mt-6">
            <div class="title"><Label label={settingsRes.string.DangerZone} /></div>
            <div class="w-32">
              <Button
                label={settingsRes.string.DeleteWorkspace}
                kind="dangerous"
                on:click={handleDelete}
                showTooltip={{ label: settingsRes.string.DeleteWorkspace }}
              />
            </div>
          </div>
        </div>
      </Scroller>
    {/if}
  </div>
</div>

<style lang="scss">
  .title {
    font-weight: 500;
    font-size: 1rem;
  }
  .ws {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 1rem;
  }

  .editBox {
    width: 16rem;
  }
</style>
