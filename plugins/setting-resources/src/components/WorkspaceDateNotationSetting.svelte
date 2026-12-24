<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { type WorkspaceSetting } from '@hcengineering/setting'
  import setting from '@hcengineering/setting'
  import ui, { DropdownLabelsIntl, type DropdownIntlItem } from '@hcengineering/ui'
  import SettingsRow from './SettingsRow.svelte'

  export let workspaceSetting: WorkspaceSetting | undefined

  const items: DropdownIntlItem[] = [
    { id: 'iso', label: ui.string.DateNotationIso },
    { id: 'regional', label: ui.string.DateNotationRegional }
  ]

  $: selected = workspaceSetting?.dateNotation === 'iso' ? 'iso' : 'regional'
</script>

<SettingsRow label={ui.string.DateNotation} description={setting.string.WorkspaceDateNotationDescription}>
  <DropdownLabelsIntl label={ui.string.DateNotation} {items} {selected} />
</SettingsRow>
