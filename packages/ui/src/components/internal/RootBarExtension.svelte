<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { onDestroy } from 'svelte'
  import { location as locationStore, workspaceId } from '../../location'
  import { rootBarIdentity, type RootBarIdentity } from '../../root-bar-identity'
  import { rootBarExtensions } from '../../utils'
  import Component from '../Component.svelte'
  import { rootBarExtensionTargets } from './root-bar-extension-targets'
  import { portal } from '../../portal'

  export let position: 'left' | 'right'
  let parking: HTMLDivElement

  $: target = $rootBarExtensionTargets[position]
  let oldLoc: string | undefined = undefined
  onDestroy(
    locationStore.subscribe((newLocation) => {
      if (oldLoc !== undefined && oldLoc !== newLocation.path[0]) {
        rootBarExtensions.set([])
      }
      oldLoc = newLocation.path[0]
    })
  )

  $: identity =
    $rootBarIdentity?.workspace === $workspaceId && $locationStore.path[0] === 'workbench'
      ? $rootBarIdentity
      : undefined
  let previousIdentity: RootBarIdentity | undefined
  let generation = 0
  $: if (identity !== previousIdentity) {
    previousIdentity = identity
    generation++
  }
  $: sorted = [...$rootBarExtensions].sort((a, b) => a[1].order - b[1].order)
</script>

<div hidden bind:this={parking} />
<div class="flex-row-center flex-gap-0-5 clear-mins" use:portal={target?.element ?? parking}>
  {#key generation}
    {#if identity !== undefined}
      {#each sorted as ext (ext[1].id)}
        {#if ext[0] === position}
          <div id={ext[1].id} class="clear-mins" hidden={target?.exclude.includes(ext[1].component)}>
            <Component
              is={ext[1].component}
              props={ext[1].props}
              on:close={() => {
                rootBarExtensions.update((cur) => {
                  return cur.filter((it) => it[1].id !== ext[1].id)
                })
              }}
            />
          </div>
        {/if}
      {/each}
    {/if}
  {/key}
</div>
