<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Ref } from '@hcengineering/core'
  import { Card, getClient } from '@hcengineering/presentation'
  import type { Project } from '@hcengineering/tracker'
  import { Button, Label, Loading, Status } from '@hcengineering/ui'
  import workbench, { type ProjectFolder, type ProjectFolderTree } from '@hcengineering/workbench'
  import { watchProjectFolders } from '@hcengineering/workbench-resources'
  import { onMount } from 'svelte'
  import tracker from '../../plugin'
  import {
    changeProjectFolder,
    projectFolderDestinationPublic,
    ProjectFolderConflictError,
    readProjectFolderTree
  } from './project-folder-actions'
  import ProjectFolderPicker from './ProjectFolderPicker.svelte'

  export let project: Project

  const client = getClient()
  let tree: ProjectFolderTree | null | undefined
  let homeFolder: Ref<ProjectFolder> | null = null
  let expectedHome: Ref<ProjectFolder> | null = null
  let expectedDestinationPublic: boolean | undefined
  let shortcutFolder: Ref<ProjectFolder> | null = null
  let expectedShortcutPublic: boolean | undefined
  let shortcutConflict: ProjectFolderConflictError | undefined
  let initialized = false
  let error = false
  let pending = false

  onMount(() =>
    watchProjectFolders(client, (value) => {
      if (!initialized && value?.canManage === true) {
        loadHome(value)
        initialized = true
      }
      tree = value
    })
  )

  $: links = tree?.references.filter(({ projectId }) => projectId === project._id) ?? []

  function loadHome(value: ProjectFolderTree): void {
    homeFolder = value.placements.find(({ projectId }) => projectId === project._id)?.homeFolder ?? null
    expectedHome = homeFolder
    expectedDestinationPublic = projectFolderDestinationPublic(value, homeFolder)
  }

  async function reload(): Promise<void> {
    const current = await readProjectFolderTree(client).catch(() => null)
    if (current?.canManage !== true) return
    tree = current
    if (homeFolder !== null && !current.folders.some(({ _id }) => _id === homeFolder)) loadHome(current)
    if (!current.folders.some(({ _id }) => _id === shortcutFolder)) selectShortcut(null)
  }

  function selectHome(id: Ref<ProjectFolder> | null): void {
    homeFolder = id
    expectedDestinationPublic = projectFolderDestinationPublic(tree, id)
  }

  async function save(): Promise<void> {
    const destination = homeFolder
    if (destination === expectedHome) return
    try {
      await changeProjectFolder(client, {
        op: 'setHome',
        projectId: project._id,
        folderId: destination,
        expectedHome,
        expectedDestinationPublic
      })
    } catch (err) {
      if (err instanceof ProjectFolderConflictError) {
        const { conflict } = err
        if (conflict.conflict === 'home') {
          expectedHome = conflict.currentHome
          selectHome(expectedHome)
        } else if (conflict.conflict === 'folder') {
          await reload()
        } else if (homeFolder === destination) {
          expectedDestinationPublic = conflict.isPublic
        }
      }
      throw err
    }
  }

  function selectShortcut(id: Ref<ProjectFolder> | null): void {
    shortcutFolder = id
    expectedShortcutPublic = projectFolderDestinationPublic(tree, id)
    shortcutConflict = undefined
  }

  async function submit(op: 'addReference' | 'removeReference', id: Ref<ProjectFolder> | null): Promise<void> {
    pending = true
    error = false
    shortcutConflict = undefined
    try {
      await changeProjectFolder(client, {
        op,
        projectId: project._id,
        folderId: id,
        ...(op === 'addReference' ? { expectedDestinationPublic: expectedShortcutPublic } : {})
      })
    } catch (err) {
      if (err instanceof ProjectFolderConflictError) {
        if (err.conflict.conflict === 'folder') await reload()
        else if (err.conflict.conflict === 'destination' && shortcutFolder === id) {
          expectedShortcutPublic = err.conflict.isPublic
        }
        shortcutConflict = err
      } else {
        error = true
      }
    } finally {
      pending = false
    }
  }
</script>

<Card
  label={tracker.string.MoveProjectToFolder}
  okLabel={tracker.string.Save}
  canSave={tree?.canManage === true && !pending && expectedDestinationPublic !== undefined}
  okAction={save}
  width="medium"
  on:close
>
  {#if tree === undefined}
    <Loading />
  {:else if tree?.canManage !== true}
    <p role="status"><Label label={tracker.string.ProjectActionFailed} /></p>
  {:else}
    <ProjectFolderPicker
      folders={tree.folders}
      value={homeFolder}
      on:change={({ detail }) => selectHome(detail)}
      label={workbench.string.SharedProjectFolders}
    />
    <ProjectFolderPicker
      folders={tree.folders}
      value={shortcutFolder}
      on:change={({ detail }) => selectShortcut(detail)}
      label={tracker.string.AddProjectFolderShortcut}
    />
    <Button
      label={tracker.string.AddProjectFolderShortcut}
      disabled={shortcutFolder === null ||
        expectedShortcutPublic === undefined ||
        shortcutFolder === homeFolder ||
        pending ||
        links.some((link) => link.folderId === shortcutFolder)}
      on:click={() => {
        void submit('addReference', shortcutFolder)
      }}
    />
    {#if shortcutConflict !== undefined}
      <div role="alert"><Status status={shortcutConflict.status} overflow={false} /></div>
    {/if}
    {#each links as link (link.folderId)}
      {@const folder = tree.folders.find(({ _id }) => _id === link.folderId)}
      {#if folder !== undefined}
        <Button
          label={tracker.string.RemoveProjectFolderShortcut}
          labelParams={{ folder: folder.name }}
          disabled={pending}
          on:click={() => {
            void submit('removeReference', link.folderId)
          }}
        />
      {/if}
    {/each}
    {#if error}
      <p role="alert"><Label label={tracker.string.ProjectActionFailed} /></p>
    {/if}
  {/if}
</Card>
