<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import core, { AccountRole, getCurrentAccount, resolveBrandingTheme } from '@hcengineering/core'
  import { getMetadata } from '@hcengineering/platform'
  import { getClient } from '@hcengineering/presentation'
  import setting, { type WorkspaceSetting } from '@hcengineering/setting'
  import { DropdownLabels, type DropdownTextItem, Label } from '@hcengineering/ui'
  import SettingsRow from './SettingsRow.svelte'

  export let workspaceSetting: WorkspaceSetting | undefined

  const client = getClient()
  const canEdit = getCurrentAccount().role === AccountRole.Owner
  const catalog = getMetadata(setting.metadata.WorkspaceThemes) ?? []
  const items: DropdownTextItem[] = [
    { id: '', label: '' },
    ...catalog.map((theme) => ({ id: theme.id, label: theme.name }))
  ]
  let busy = false
  let error = false

  $: selected = resolveBrandingTheme(catalog, workspaceSetting?.theme)?.id ?? ''
  $: selectedName = catalog.find((theme) => theme.id === selected)?.name ?? ''

  async function changeTheme (id: string): Promise<void> {
    if (!canEdit || busy) return
    const theme = id === '' ? null : id
    busy = true
    error = false
    try {
      const existing = await client.findOne(setting.class.WorkspaceSetting, { _id: setting.ids.WorkspaceSetting })
      if (existing === undefined) {
        await client.createDoc(
          setting.class.WorkspaceSetting,
          core.space.Workspace,
          { theme },
          setting.ids.WorkspaceSetting
        )
      } else {
        await client.diffUpdate(existing, { theme })
      }
    } catch {
      error = true
    } finally {
      busy = false
    }
  }
</script>

{#if catalog.length > 0}
  <SettingsRow label={setting.string.WorkspaceTheme} description={setting.string.WorkspaceThemeDescription}>
    <DropdownLabels
      label={setting.string.WorkspaceTheme}
      {items}
      {selected}
      autoSelect={false}
      disabled={!canEdit || busy}
      kind="regular"
      size="medium"
      on:selected={(event) => void changeTheme(event.detail)}
    >
      <span slot="content">
        {#if selected === ''}
          <Label label={setting.string.WorkspaceThemeDefault} />
        {:else}
          {selectedName}
        {/if}
      </span>
    </DropdownLabels>
  </SettingsRow>
  {#if error}
    <div class="error" role="alert"><Label label={setting.string.ColorSaveFailed} /></div>
  {/if}
{/if}

<style>
  .error {
    color: var(--theme-error-color, #e05252);
    font-size: 0.8125rem;
  }
</style>
