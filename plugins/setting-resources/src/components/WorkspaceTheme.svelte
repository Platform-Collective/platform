<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import core, { AccountRole, getCurrentAccount, resolveBrandingTheme } from '@hcengineering/core'
  import { getEmbeddedLabel, getMetadata } from '@hcengineering/platform'
  import { getClient } from '@hcengineering/presentation'
  import setting, { type WorkspaceSetting } from '@hcengineering/setting'
  import { DropdownLabelsIntl, type DropdownIntlItem, Label } from '@hcengineering/ui'
  import SettingsRow from './SettingsRow.svelte'

  export let workspaceSetting: WorkspaceSetting | undefined

  const defaultThemeId = -1
  const client = getClient()
  const canEdit = getCurrentAccount().role === AccountRole.Owner
  const catalog = getMetadata(setting.metadata.WorkspaceThemes) ?? []
  const items: DropdownIntlItem[] = [
    { id: defaultThemeId, label: setting.string.WorkspaceThemeDefault },
    ...catalog.map((theme) => ({ id: theme.id, label: getEmbeddedLabel(theme.label) }))
  ]
  let busy = false
  let error = false
  let selectorRevision = 0

  $: selected = resolveBrandingTheme(catalog, workspaceSetting?.theme)?.id ?? defaultThemeId

  async function changeTheme(event: CustomEvent<string | number | undefined>): Promise<void> {
    const id = event.detail
    if (!canEdit || busy || (id !== defaultThemeId && typeof id !== 'string')) return
    const theme = id === defaultThemeId ? null : resolveBrandingTheme(catalog, id)?.id
    if (theme === undefined) return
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
      // Reset the dropdown to the selection confirmed by the workspace settings.
      selectorRevision++
      error = true
    } finally {
      busy = false
    }
  }
</script>

{#if catalog.length > 0}
  <SettingsRow label={setting.string.WorkspaceTheme} description={setting.string.WorkspaceThemeDescription}>
    {#key selectorRevision}
      <DropdownLabelsIntl
        label={setting.string.WorkspaceTheme}
        {items}
        {selected}
        disabled={!canEdit || busy}
        kind="regular"
        size="medium"
        dataId="workspace-theme"
        withSearch
        on:selected={changeTheme}
      />
    {/key}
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
