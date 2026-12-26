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
  import { Asset, getResource, translate } from '@hcengineering/platform'
  import { ComponentExtensions, getClient, reduceCalls } from '@hcengineering/presentation'
  import {
    AnySvelteComponent,
    closePanel,
    getCurrentLocation,
    Icon,
    languageStore,
    type Location,
    locationToUrl,
    ModernTab,
    navigate,
    rawLocation
  } from '@hcengineering/ui'
  import view from '@hcengineering/view'
  import { showMenu } from '@hcengineering/view-resources'
  import { WorkbenchTab } from '@hcengineering/workbench'

  import workbench from '../plugin'
  import { closeTab, getTabDataByLocation, getTabLocation, selectTab, tabIdStore, tabsStore } from '../workbench'

  export let tab: WorkbenchTab

  const client = getClient()

  let name: string | undefined = tab.name
  let icon: Asset | AnySvelteComponent | undefined
  let iconProps: Record<string, any> | undefined

  let lastLocUrl: string | undefined = undefined
  let lastLang: string | undefined = undefined
  let tabUrl: string

  const update = reduceCalls(async (tab: WorkbenchTab, lang: string, loc: Location, url: string): Promise<void> => {
    if (lastLocUrl === url && lastLang === lang) return

    const data = await getTabDataByLocation(loc)
    const resolvedName = data.name ?? (await translate(data.label, {}, lang))
    const resolvedIcon = data.iconComponent === undefined ? data.icon : await getResource(data.iconComponent)
    if (url !== tabUrl || lang !== $languageStore) return

    lastLocUrl = url
    lastLang = lang
    name = resolvedName
    icon = resolvedIcon
    iconProps = data.iconProps

    if (tab.name !== name && tab.location === url && tabLoc.path[1] === getCurrentLocation().path[1]) {
      const op = client.apply(undefined, undefined, true)
      await client.diffUpdate(tab, { name })
      await op.commit()
    }
  })

  $: tabLoc = $tabIdStore === tab._id ? $rawLocation : getTabLocation(tab)
  $: tabUrl = locationToUrl(tabLoc)
  $: void update(tab, $languageStore, tabLoc, tabUrl)

  function handleClickTab(): void {
    selectTab(tab._id)
    // Selecting may move the tab (e.g. away from a removed document), so read its location afterwards.
    const tabLoc = getTabLocation($tabsStore.find((t) => t._id === tab._id) ?? tab)
    const loc = getCurrentLocation()
    const currentApp = loc.path[2]
    const newApp = tabLoc.path[2]
    if (newApp && newApp !== currentApp) {
      closePanel(false)
    }
    navigate(tabLoc)
  }

  function handleCloseTab(): void {
    void closeTab(tab)
  }

  function handleMenu(event: CustomEvent<MouseEvent>): void {
    event.preventDefault()
    event.stopPropagation()

    showMenu(event.detail, { object: tab, baseMenuClass: workbench.class.WorkbenchTab })
  }
</script>

<ModernTab
  label={name}
  {icon}
  {iconProps}
  maxSize="12rem"
  highlighted={$tabIdStore === tab._id}
  canClose={$tabsStore.length > 1 && !tab.isPinned}
  on:click={handleClickTab}
  on:close={handleCloseTab}
  on:contextmenu={handleMenu}
>
  <svelte:fragment slot="prefix">
    <ComponentExtensions extension={workbench.extensions.WorkbenchTabExtensions} props={{ tab }} />
  </svelte:fragment>
  <svelte:fragment slot="postfix">
    {#if tab.isPinned}
      <Icon icon={view.icon.PinTack} size="x-small" />
    {:else if $tabsStore.length === 1}
      <div />
    {/if}
  </svelte:fragment>
</ModernTab>
