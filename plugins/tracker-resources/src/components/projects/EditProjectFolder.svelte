<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Ref } from '@hcengineering/core'
  import { Card, getClient, MessageBox } from '@hcengineering/presentation'
  import { Button, EditBox, Label, Loading, showPopup } from '@hcengineering/ui'
  import {
    indexProjectFolders,
    projectFolderPath,
    type ProjectFolder,
    type ProjectFolderTree
  } from '@hcengineering/workbench'
  import { watchProjectFolders } from '@hcengineering/workbench-resources'
  import { createEventDispatcher, onMount } from 'svelte'
  import tracker from '../../plugin'
  import {
    changeProjectFolder,
    projectFolderDestinationPublic,
    ProjectFolderConflictError,
    readProjectFolderTree
  } from './project-folder-actions'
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
  let expectedDestinationPublic: boolean | undefined
  let deleteTree: ProjectFolderTree | null | undefined
  let isPrivate = false
  let position = 1

  onMount(() =>
    watchProjectFolders(client, (value) => {
      if (!initialized && value?.canManage === true) {
        const current = value.folders.find(({ _id }) => _id === folderId)
        revision = current?.revision
        name = current?.name ?? ''
        parent = current === undefined ? initialParent : current.parent
        expectedDestinationPublic = projectFolderDestinationPublic(value, parent)
        isPrivate = current?.private === true
        const siblings = indexProjectFolders(value.folders).get(parent) ?? []
        position = current === undefined ? siblings.length + 1 : siblings.findIndex(({ _id }) => _id === folderId) + 1
        initialized = true
      }
      tree = value
      if (deleteTree === null && value?.canManage === true) deleteTree = value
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

  function selectParent(id: Ref<ProjectFolder> | null): void {
    parent = id
    expectedDestinationPublic = projectFolderDestinationPublic(tree, id)
  }

  function confirmDelete(id: Ref<ProjectFolder>): void {
    const deleteFolders = deleteTree?.folders ?? folders
    const deleteById = new Map(deleteFolders.map((folder) => [folder._id, folder]))
    const deleteRevision = deleteTree === undefined ? revision : deleteById.get(id)?.revision
    if (deleteRevision === undefined) return
    showPopup(MessageBox, {
      label: tracker.string.DeleteSharedProjectFolder,
      labelStr: projectFolderPath(deleteById, id)
        .map(({ name }) => name)
        .join(' / '),
      message: tracker.string.DeleteSharedProjectFolderConfirm,
      dangerous: true,
      retryOnError: false,
      action: async () => {
        try {
          await changeProjectFolder(client, { op: 'deleteFolder', folderId: id, revision: deleteRevision })
        } catch (err) {
          deleteTree = await readProjectFolderTree(client).catch(() => null)
          throw err
        }
        dispatch('close')
      }
    })
  }

  async function save(): Promise<void> {
    const destination = parent
    try {
      await changeProjectFolder(client, {
        op: 'saveFolder',
        folderId,
        revision,
        name,
        parent: destination,
        private: isPrivate,
        position: Math.min(position, maxPosition),
        expectedDestinationPublic
      })
    } catch (err) {
      if (
        err instanceof ProjectFolderConflictError &&
        err.conflict.conflict === 'destination' &&
        parent === destination
      ) {
        expectedDestinationPublic = err.conflict.isPublic
      }
      throw err
    }
  }
</script>

<Card
  label={folderId === undefined ? tracker.string.CreateSharedProjectFolder : tracker.string.EditSharedProjectFolder}
  okLabel={tracker.string.Save}
  canSave={canEdit &&
    expectedDestinationPublic !== undefined &&
    name.trim() !== '' &&
    name.trim().length <= 160 &&
    Number.isInteger(position) &&
    position > 0}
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
      value={parent}
      on:change={({ detail }) => selectParent(detail)}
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
      <Button
        label={tracker.string.DeleteSharedProjectFolder}
        disabled={deleteTree === null}
        on:click={() => folderId && confirmDelete(folderId)}
      />
    {/if}
  {/if}
</Card>
