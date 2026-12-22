<!--
// Copyright © 2020 Anticrm Platform Contributors.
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
  import core, { Doc, Ref, Space, AccountRole, getCurrentAccount, hasAccountRole } from '@hcengineering/core'
  import { IntlString, getResource } from '@hcengineering/platform'
  import preference from '@hcengineering/preference'
  import { createQuery, getClient } from '@hcengineering/presentation'
  import {
    Action,
    AnyComponent,
    IconAdd,
    IconFolder,
    IconSearch,
    getCurrentResolvedLocation,
    navigate,
    showPopup
  } from '@hcengineering/ui'
  import { TreeNode } from '@hcengineering/view-resources'
  import workbench, {
    indexProjectFolders,
    PROJECT_FOLDERS_CONFIGURATION,
    type ProjectFolder,
    type ProjectFolderTree,
    type SpacesNavModel
  } from '@hcengineering/workbench'
  import { createEventDispatcher, onDestroy, onMount } from 'svelte'
  import { writable } from 'svelte/store'
  import { InboxNotificationsClientImpl } from '@hcengineering/notification-resources'
  import { DocNotifyContext, InboxNotification } from '@hcengineering/notification'

  import plugin from '../../plugin'
  import { placeVisibleProjects, watchProjectFolders } from '../../project-folders'
  import ProjectFolderBranch from './ProjectFolderBranch.svelte'
  import TreeSeparator from './TreeSeparator.svelte'
  import SpacesNavItem from './SpacesNavItem.svelte'

  export let model: SpacesNavModel
  export let currentSpace: Ref<Space> | undefined
  export let spaces: Space[]
  export let currentSpecial: string | undefined
  export let currentFragment: string | undefined
  export let hasSpaceBrowser: boolean = false
  export let deselect: boolean = false
  export let separate: boolean = false

  const client = getClient()
  const dispatch = createEventDispatcher<{ open: undefined }>()

  const addSpace = (addSpaceLabel: IntlString, createComponent: AnyComponent): Action => ({
    label: addSpaceLabel,
    icon: IconAdd,
    action: async (_id: Ref<Doc>): Promise<void> => {
      dispatch('open')
      showPopup(createComponent, {}, 'top')
    }
  })

  const browseSpaces: Action = {
    label: plugin.string.BrowseSpaces,
    icon: IconSearch,
    action: async (_id: Ref<Doc>): Promise<void> => {
      const loc = getCurrentResolvedLocation()
      loc.path[3] = 'spaceBrowser'
      loc.path.length = 4
      dispatch('open')
      navigate(loc)
    }
  }

  let projectFolders: ProjectFolderTree | null = null

  const configurationQuery = createQuery()
  onMount(() => {
    if (model.projectFolders === undefined || !hasAccountRole(getCurrentAccount(), AccountRole.User)) return
    let stop: (() => void) | undefined
    configurationQuery.query(core.class.PluginConfiguration, { _id: PROJECT_FOLDERS_CONFIGURATION }, ([config]) => {
      if (config?.enabled === true) {
        stop ??= watchProjectFolders(client, (tree) => {
          projectFolders = tree
        })
      } else {
        stop?.()
        stop = undefined
        projectFolders = null
      }
    })
    return () => {
      stop?.()
    }
  })

  function getFolderActions(id: Ref<ProjectFolder>): Promise<Action[]> {
    const config = model.projectFolders
    if (config === undefined || projectFolders?.canManage !== true) return Promise.resolve([])
    return Promise.resolve([
      {
        label: config.createLabel,
        icon: IconAdd,
        action: async () => {
          dispatch('open')
          showPopup(config.editor, { initialParent: id }, 'top')
        }
      },
      {
        label: config.editLabel,
        action: async () => {
          dispatch('open')
          showPopup(config.editor, { folderId: id }, 'top')
        }
      }
    ])
  }

  function spaceActions(space: Space, tree: ProjectFolderTree | null): Action[] {
    const starSpace: Action = {
      label: preference.string.Star,
      icon: preference.icon.Star,
      action: async () => {
        await client.createDoc(preference.class.SpacePreference, core.space.Workspace, {
          attachedTo: space._id
        })
      }
    }
    const config = model.projectFolders
    if (config === undefined || tree?.canManage !== true || tree.folders.length === 0) return [starSpace]
    return [
      starSpace,
      {
        label: config.placementLabel,
        action: async () => {
          dispatch('open')
          showPopup(config.placement, { project: space }, 'top')
        }
      }
    ]
  }

  const inboxClient = InboxNotificationsClientImpl.getClient()
  const notifyContextByDocStore = inboxClient.contextByDoc
  const inboxNotificationsByContextStore = inboxClient.inboxNotificationsByContext

  function isChanged(
    space: Space,
    notifyContextByDoc: Map<Ref<Doc>, DocNotifyContext>,
    inboxNotificationsByContext: Map<Ref<DocNotifyContext>, InboxNotification[]>
  ): boolean {
    const context = notifyContextByDoc.get(space._id)

    if (context === undefined) {
      return false
    }

    const inboxNotifications = inboxNotificationsByContext.get(context._id) ?? []

    return inboxNotifications.filter(({ isViewed }) => !isViewed).length > 0
  }

  function getParentActions(tree: ProjectFolderTree | null): Action[] {
    const result = hasSpaceBrowser ? [browseSpaces] : []
    if (
      hasAccountRole(getCurrentAccount(), AccountRole.User) &&
      model.addSpaceLabel !== undefined &&
      model.createComponent !== undefined
    ) {
      result.push(addSpace(model.addSpaceLabel, model.createComponent))
    }
    const folderConfig = model.projectFolders
    if (tree?.canManage === true && folderConfig !== undefined) {
      result.push({ ...addSpace(folderConfig.createLabel, folderConfig.editor), icon: IconFolder, inline: true })
    }
    return result
  }

  const filteredSpaces = writable<Space[]>([])
  let filterGeneration = 0

  onDestroy(() => {
    filterGeneration++
  })

  async function updateSpaces(spaces: Space[], rule: SpacesNavModel['visibleIf']): Promise<void> {
    const generation = ++filterGeneration
    if (rule === undefined) {
      filteredSpaces.set(spaces)
      return
    }

    try {
      const visibleIf = await getResource(rule)
      const result: Space[] = []
      for (const space of spaces) {
        if (generation !== filterGeneration) return
        if (await visibleIf(space)) result.push(space)
      }
      if (generation === filterGeneration) filteredSpaces.set(result)
    } catch {
      if (generation === filterGeneration) filteredSpaces.set([])
    }
  }

  $: void updateSpaces(spaces, model.visibleIf)
  $: visibleSpace = $filteredSpaces.find((fs) => fs._id === currentSpace)
  $: folderChildren = indexProjectFolders(projectFolders?.folders ?? [])
  $: folderProjects = projectFolders === null ? new Map() : placeVisibleProjects(projectFolders, $filteredSpaces)
  $: empty = $filteredSpaces.length === 0 && (projectFolders?.folders.length ?? 0) === 0
  $: visible =
    visibleSpace !== undefined &&
    (currentSpecial !== undefined || currentFragment !== undefined || currentFragment !== '') &&
    !deselect &&
    !empty
</script>

<TreeNode
  _id={'tree-' + model.id}
  label={model.label}
  actions={async () => getParentActions(projectFolders)}
  highlighted={visible}
  isFold={!empty}
  {empty}
  {visible}
>
  {#if projectFolders !== null && projectFolders.folders.length > 0}
    <ProjectFolderBranch
      children={folderChildren}
      projects={folderProjects}
      unassigned={projectFolders.unassigned}
      unassignedLabel={workbench.string.UnassignedProjects}
      canManage={projectFolders.canManage}
      actions={getFolderActions}
      let:entry
    >
      <SpacesNavItem
        {model}
        space={entry.space}
        shortcutId={entry.shortcutId}
        {currentSpace}
        {currentSpecial}
        {currentFragment}
        {deselect}
        isChanged={isChanged(entry.space, $notifyContextByDocStore, $inboxNotificationsByContextStore)}
        spaceActions={spaceActions(entry.space, projectFolders)}
      />
    </ProjectFolderBranch>
  {:else}
    {#each $filteredSpaces as space, i (space._id)}
      {#if separate && model.specials && i !== 0}<TreeSeparator line />{/if}
      <SpacesNavItem
        {model}
        {space}
        {currentSpace}
        {currentSpecial}
        {currentFragment}
        {deselect}
        isChanged={isChanged(space, $notifyContextByDocStore, $inboxNotificationsByContextStore)}
        spaceActions={spaceActions(space, projectFolders)}
      />
    {/each}
  {/if}

  <svelte:fragment slot="visible">
    {#if visibleSpace}
      <SpacesNavItem
        {model}
        space={visibleSpace}
        {currentSpace}
        {currentSpecial}
        {currentFragment}
        {deselect}
        isChanged={isChanged(visibleSpace, $notifyContextByDocStore, $inboxNotificationsByContextStore)}
        spaceActions={spaceActions(visibleSpace, projectFolders)}
        forciblyCollapsed
      />
    {/if}
  </svelte:fragment>
</TreeNode>
