<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Ref } from '@hcengineering/core'
  import { translateCB, type IntlString } from '@hcengineering/platform'
  import { Label, themeStore } from '@hcengineering/ui'
  import workbench, { type ProjectFolder, type ProjectFolderTree } from '@hcengineering/workbench'

  export let folders: ProjectFolderTree['folders']
  export let value: Ref<ProjectFolder> | null = null
  export let label: IntlString
  export let allowUnassigned = true
  export let unassignedLabel = workbench.string.UnassignedProjects

  let unassignedText = ''
  $: translateCB(unassignedLabel, {}, $themeStore.language, (text) => { unassignedText = text })
  $: byId = new Map(folders.map((folder) => [folder._id, folder]))
  $: choices = folders
    .map((folder) => ({ id: folder._id, title: getPath(folder, byId) }))
    .sort((a, b) => a.title.localeCompare(b.title))

  function getPath(
    folder: ProjectFolderTree['folders'][number],
    byId: ReadonlyMap<Ref<ProjectFolder>, ProjectFolderTree['folders'][number]>
  ): string {
    const names = [folder.name]
    const seen = new Set([folder._id])
    let parent = folder.parent
    while (parent !== null && !seen.has(parent)) {
      seen.add(parent)
      const next = byId.get(parent)
      if (next === undefined) break
      names.push(next.name)
      parent = next.parent
    }
    return names.reverse().join(' / ')
  }
</script>

<label class="folder-picker">
  <Label {label} />
  <select bind:value>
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
