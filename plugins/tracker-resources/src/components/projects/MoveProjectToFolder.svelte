<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Ref } from '@hcengineering/core'
  import { Card, getClient } from '@hcengineering/presentation'
  import type { Project } from '@hcengineering/tracker'
  import { Button, Label, Loading } from '@hcengineering/ui'
  import workbench, { type ProjectFolder, type ProjectFolderTree } from '@hcengineering/workbench'
  import { watchProjectFolders } from '@hcengineering/workbench-resources'
  import { onMount } from 'svelte'
  import tracker from '../../plugin'
  import {
    changeProjectFolder,
    projectFolderDestinationPublic,
    ProjectFolderConflictError
  } from './project-folder-actions'
  import ProjectFolderPicker from './ProjectFolderPicker.svelte'

  export let project: Project

  const client = getClient()
  let tree: ProjectFolderTree | null | undefined
  let homeFolder: Ref<ProjectFolder> | null = null
  let expectedHome: Ref<ProjectFolder> | null = null
  let expectedDestinationPublic: boolean | undefined
  let shortcutFolder: Ref<ProjectFolder> | null = null
  let initialized = false
  let error = false
  let pending = false

  onMount(() =>
    watchProjectFolders(client, (value) => {
      if (!initialized && value?.canManage === true) {
        homeFolder = value.placements.find(({ projectId }) => projectId === project._id)?.homeFolder ?? null
        expectedHome = homeFolder
        expectedDestinationPublic = projectFolderDestinationPublic(value, homeFolder)
        initialized = true
      }
      tree = value
    })
  )

  $: links = tree?.references.filter(({ projectId }) => projectId === project._id) ?? []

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
        } else if (homeFolder === destination) {
          expectedDestinationPublic = conflict.isPublic
        }
      }
      throw err
    }
  }

  async function submit(op: 'addReference' | 'removeReference', id: Ref<ProjectFolder> | null): Promise<void> {
    pending = true
    error = false
    try {
      await changeProjectFolder(client, { op, projectId: project._id, folderId: id })
    } catch {
      error = true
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
      bind:value={shortcutFolder}
      label={tracker.string.AddProjectFolderShortcut}
    />
    <Button
      label={tracker.string.AddProjectFolderShortcut}
      disabled={shortcutFolder === null ||
        shortcutFolder === homeFolder ||
        pending ||
        links.some((link) => link.folderId === shortcutFolder)}
      on:click={() => {
        void submit('addReference', shortcutFolder)
      }}
    />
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
