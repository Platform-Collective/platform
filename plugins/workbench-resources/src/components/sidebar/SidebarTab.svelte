<!--
// Copyright © 2024 Hardcore Engineering Inc.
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
  import { Analytics } from '@hcengineering/analytics'
  import { Action, Menu, ModernTab, showPopup } from '@hcengineering/ui'
  import { Widget, WidgetTab } from '@hcengineering/workbench'
  import { getResource } from '@hcengineering/platform'

  export let tab: WidgetTab
  export let widget: Widget
  export let selected = false
  export let actions: Action[] = []

  let icon: WidgetTab['icon']
  let iconRequest = 0
  $: void updateIcon(tab, widget).catch(Analytics.handleError)

  async function updateIcon(tab: WidgetTab, widget: Widget): Promise<void> {
    const request = ++iconRequest
    icon = tab.icon ?? widget.icon
    if (tab.iconComponent !== undefined) {
      const component = await getResource(tab.iconComponent)
      if (request === iconRequest) icon = component
    }
  }

  function handleMenu(event: CustomEvent<MouseEvent>): void {
    if (actions.length === 0) {
      return
    }
    event.preventDefault()
    event.stopPropagation()

    showPopup(Menu, { actions }, event.detail.target as HTMLElement)
  }
</script>

<ModernTab
  label={tab.name}
  hasMenu={actions.length > 0}
  labelIntl={tab.label ?? widget.label}
  highlighted={selected}
  orientation="vertical"
  kind={tab.isPinned ? 'secondary' : 'primary'}
  readonly={tab.readonly}
  {icon}
  iconProps={tab.iconProps}
  canClose={!tab.isPinned}
  maxSize="13.5rem"
  on:close
  on:click
  on:contextmenu={handleMenu}
/>
