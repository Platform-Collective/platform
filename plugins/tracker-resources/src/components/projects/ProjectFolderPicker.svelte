<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Ref } from '@hcengineering/core'
  import { translateCB, type IntlString } from '@hcengineering/platform'
  import { Label, themeStore } from '@hcengineering/ui'
  import workbench, { projectFolderPath, type ProjectFolder, type ProjectFolderTree } from '@hcengineering/workbench'
  import { createEventDispatcher } from 'svelte'

  export let folders: ProjectFolderTree['folders']
  export let value: Ref<ProjectFolder> | null = null
  export let label: IntlString
  export let allowUnassigned = true
  export let unassignedLabel = workbench.string.UnassignedProjects

  const dispatch = createEventDispatcher<{ change: Ref<ProjectFolder> | null }>()
  let unassignedText = ''
  $: translateCB(unassignedLabel, {}, $themeStore.language, (text) => {
    unassignedText = text
  })
  $: byId = new Map(folders.map((folder) => [folder._id, folder]))
  $: choices = folders
    .map(({ _id }) => ({
      id: _id,
      title: projectFolderPath(byId, _id)
        .map(({ name }) => name)
        .join(' / ')
    }))
    .sort((a, b) => a.title.localeCompare(b.title))
</script>

<label class="folder-picker">
  <Label {label} />
  <select bind:value on:change={() => dispatch('change', value)}>
    {#if allowUnassigned}
      <option value={null}>{unassignedText}</option>
    {/if}
    {#each choices as item (item.id)}
      <option value={item.id}>{item.title}</option>
    {/each}
  </select>
</label>

<style lang="scss">
  .folder-picker {
    display: grid;
    gap: 0.375rem;
    min-inline-size: 0;

    select {
      inline-size: 100%;
      padding: 0.375rem 0.5rem;
      border: 1px solid var(--theme-divider-color);
      border-radius: 0.375rem;
      background: var(--theme-bg-primary);
      color: inherit;
    }
  }
</style>
