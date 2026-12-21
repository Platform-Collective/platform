<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Ref } from '@hcengineering/core'
  import { Card, getClient, MessageBox } from '@hcengineering/presentation'
  import { Button, EditBox, Label, Loading, showPopup } from '@hcengineering/ui'
  import workbench, {
    indexProjectFolders,
    projectFolderPath,
    type ProjectFolder,
    type ProjectFolderTree
  } from '@hcengineering/workbench'
  import { watchProjectFolders } from '@hcengineering/workbench-resources'
  import { createEventDispatcher, onMount } from 'svelte'
  import tracker from '../../plugin'
  import { changeProjectFolder } from './project-folder-actions'
  import ProjectFolderPicker from './ProjectFolderPicker.svelte'

  export let folderId: Ref<ProjectFolder> | undefined = undefined
  export let initialParent: Ref<ProjectFolder> | null = null

  const dispatch = createEventDispatcher<{ close: undefined }>()
  const client = getClient()
  let tree: ProjectFolderTree | null | undefined
  let initialized = false
  let revision: string | undefined
  let name = ''
  let parent = initialParent
  let isPrivate = false
  let position = 1

  onMount(() =>
    watchProjectFolders(client, (value) => {
      if (!initialized && value?.canManage === true) {
        const current = value.folders.find(({ _id }) => _id === folderId)
        revision = current?.revision
        name = current?.name ?? ''
        parent = current?.parent ?? initialParent
        isPrivate = current?.private === true
        const siblings = indexProjectFolders(value.folders).get(parent) ?? []
        position = current === undefined ? siblings.length + 1 : siblings.findIndex(({ _id }) => _id === folderId) + 1
        initialized = true
      }
      tree = value
    })
  )

  $: folders = tree?.folders ?? []
  $: byId = new Map(folders.map((folder) => [folder._id, folder]))
  $: parents =
    folderId === undefined
      ? folders
      : folders.filter((folder) => !projectFolderPath(byId, folder._id).some(({ _id }) => _id === folderId))
  $: maxPosition = 1 + parents.filter((folder) => folder.parent === parent).length
  $: canEdit = tree?.canManage === true && (folderId === undefined || byId.has(folderId))

  function confirmDelete(id: Ref<ProjectFolder>): void {
    showPopup(MessageBox, {
      label: tracker.string.DeleteSharedProjectFolder,
      message: tracker.string.DeleteSharedProjectFolderConfirm,
      dangerous: true,
      action: async () => {
        await changeProjectFolder(client, { op: 'deleteFolder', folderId: id, revision })
        dispatch('close')
      }
    })
  }

  async function save(): Promise<void> {
    await changeProjectFolder(client, {
      op: 'saveFolder',
      folderId,
      revision,
      name,
      parent,
      private: isPrivate,
      position: Math.min(position, maxPosition)
    })
  }
</script>

<Card
  label={folderId === undefined ? tracker.string.CreateSharedProjectFolder : tracker.string.EditSharedProjectFolder}
  okLabel={tracker.string.Save}
  canSave={canEdit && name.trim() !== '' && name.trim().length <= 160 && Number.isInteger(position) && position > 0}
  okAction={save}
  width="medium"
  on:close
>
  {#if tree === undefined}
    <Loading />
  {:else if !canEdit}
    <p role="status"><Label label={tracker.string.ProjectActionFailed} /></p>
  {:else}
    <EditBox
      bind:value={name}
      label={tracker.string.ProjectFolderName}
      placeholder={tracker.string.ProjectFolderName}
    />
    <ProjectFolderPicker
      folders={parents}
      bind:value={parent}
      label={tracker.string.ParentProjectFolder}
      unassignedLabel={tracker.string.WorkspaceFolderRoot}
    />
    <label>
      <Label label={tracker.string.ProjectFolderPosition} />
      <input type="number" min="1" max={maxPosition} bind:value={position} />
    </label>
    <label>
      <input type="checkbox" bind:checked={isPrivate} />
      <Label label={tracker.string.PrivateProjectFolder} />
    </label>
    {#if folderId !== undefined}
      <Button label={tracker.string.DeleteSharedProjectFolder} on:click={() => folderId && confirmDelete(folderId)} />
    {/if}
  {/if}
</Card>
