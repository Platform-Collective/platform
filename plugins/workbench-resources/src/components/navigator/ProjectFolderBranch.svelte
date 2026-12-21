<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Ref } from '@hcengineering/core'
  import type { IntlString } from '@hcengineering/platform'
  import type { ProjectFolder, ProjectFolderTree } from '@hcengineering/workbench'
  import { TreeNode } from '@hcengineering/view-resources'
  import type { Action } from '@hcengineering/ui'
  import type { ProjectFolderEntry } from '../../project-folders'

  export let parent: Ref<ProjectFolder> | null = null
  export let children: ReadonlyMap<Ref<ProjectFolder> | null, ProjectFolderTree['folders']>
  export let projects: ReadonlyMap<Ref<ProjectFolder>, ProjectFolderEntry[]>
  export let unassigned: Ref<ProjectFolder>
  export let unassignedLabel: IntlString
  export let actions: (id: Ref<ProjectFolder>) => Promise<Action[]>
  export let canManage: boolean

  $: folders = children.get(parent) ?? []
</script>

{#each folders as folder (folder._id)}
  <TreeNode
    _id={'project-folder-' + folder._id}
    title={folder.name}
    folderIcon
    shouldTooltip
    type="nested"
    isFold={children.has(folder._id) || projects.has(folder._id)}
    actions={() => actions(folder._id)}
    showMenu={canManage}
  >
    <svelte:self
      parent={folder._id}
      {children}
      {projects}
      {unassigned}
      {unassignedLabel}
      {actions}
      {canManage}
      let:entry
    >
      <slot {entry} />
    </svelte:self>
  </TreeNode>
{/each}

{#if parent !== null}
  {#each projects.get(parent) ?? [] as entry (entry.space._id)}
    <slot {entry} />
  {/each}
{:else if projects.has(unassigned)}
  <TreeNode _id={'project-folder-' + unassigned} label={unassignedLabel} folderIcon type="nested" isFold>
    {#each projects.get(unassigned) ?? [] as entry (entry.space._id)}
      <slot {entry} />
    {/each}
  </TreeNode>
{/if}
