<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import core, { AccountRole, getCurrentAccount, type DateNotationFormat } from '@hcengineering/core'
  import { getClient } from '@hcengineering/presentation'
  import setting, { type WorkspaceSetting } from '@hcengineering/setting'
  import ui, { DropdownLabelsIntl, Label, type DropdownIntlItem } from '@hcengineering/ui'
  import SettingsRow from './SettingsRow.svelte'

  export let workspaceSetting: WorkspaceSetting | undefined

  const client = getClient()
  const role = getCurrentAccount().role
  const canEdit = role === AccountRole.Owner || role === AccountRole.Admin
  const items: DropdownIntlItem[] = [
    { id: 'iso', label: ui.string.DateNotationIso },
    { id: 'regional', label: ui.string.DateNotationRegional }
  ]
  let busy = false
  let error = false

  $: selected = workspaceSetting?.dateNotation === 'iso' ? 'iso' : 'regional'

  async function save(value: string | number | undefined): Promise<void> {
    if (!canEdit || busy || (value !== 'iso' && value !== 'regional')) return
    const dateNotation: DateNotationFormat = value
    busy = true
    error = false
    try {
      const existing = await client.findOne(setting.class.WorkspaceSetting, { _id: setting.ids.WorkspaceSetting })
      if (existing === undefined) {
        await client.createDoc(
          setting.class.WorkspaceSetting,
          core.space.Workspace,
          { dateNotation },
          setting.ids.WorkspaceSetting
        )
      } else if (existing.dateNotation !== dateNotation) {
        await client.update(existing, { dateNotation })
      }
    } catch (err: unknown) {
      console.error('Failed to save the workspace date format', err)
      error = true
    } finally {
      busy = false
    }
  }
</script>

<SettingsRow label={ui.string.DateNotation} description={setting.string.WorkspaceDateNotationDescription}>
  <div class="date-notation" aria-busy={busy}>
    <DropdownLabelsIntl
      label={ui.string.DateNotation}
      {items}
      {selected}
      disabled={!canEdit || busy}
      kind="regular"
      size="medium"
      dataId="workspace-date-notation"
      on:selected={(event) => save(event.detail)}
    />
    {#if error}
      <span class="error" role="alert"><Label label={setting.string.ColorSaveFailed} /></span>
    {/if}
  </div>
</SettingsRow>

<style lang="scss">
  .date-notation {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.75rem;
  }
  .error {
    color: var(--theme-error-color);
  }
</style>
