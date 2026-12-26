<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { getCurrentAccount, type Ref } from '@hcengineering/core'
  import preference from '@hcengineering/preference'
  import presentation, { IconWithEmoji, isAdminUser } from '@hcengineering/presentation'
  import { translateCB } from '@hcengineering/platform'
  import { Project, trackerId } from '@hcengineering/tracker'
  import {
    Button,
    Icon,
    IconColStar,
    Label,
    getPlatformColorDef,
    getPlatformColorForTextDef,
    themeStore,
    tooltip
  } from '@hcengineering/ui'
  import view from '@hcengineering/view'
  import { NavLink } from '@hcengineering/view-resources'
  import { createEventDispatcher } from 'svelte'
  import tracker from '../../plugin'

  export let object: Project
  export let favoriteIds: Set<Ref<Project>> = new Set()
  export let showDescription = false
  export let onToggleFavorite: ((project: Project) => void) | undefined = undefined

  const dispatch = createEventDispatcher<{ toggleFavorite: Project }>()
  $: favorite = favoriteIds.has(object._id)
  $: joined = isAdminUser() || (object.members ?? []).includes(getCurrentAccount().uuid)
  let favoriteLabel = ''
  $: translateCB(favorite ? preference.string.Unstar : preference.string.Star, {}, $themeStore.language, (value) => {
    favoriteLabel = value
  })

  function emitToggleFavorite(): void {
    onToggleFavorite?.(object)
    dispatch('toggleFavorite', object)
  }
</script>

<div class="project-cell">
  <div class="project-main">
    <div class="favorite">
      <Button
        icon={IconColStar}
        iconProps={{ fill: favorite ? 'var(--theme-warning-color)' : 'transparent' }}
        kind="ghost"
        size="small"
        title={favoriteLabel}
        showTooltip={{ label: favorite ? preference.string.Unstar : preference.string.Star }}
        on:click={emitToggleFavorite}
      />
    </div>
    <div class="project-icon" class:emoji={object.icon === view.ids.IconWithEmoji}>
      <Icon
        icon={object.icon === view.ids.IconWithEmoji ? IconWithEmoji : (object.icon ?? tracker.icon.Home)}
        iconProps={object.icon === view.ids.IconWithEmoji
          ? { icon: object.color }
          : {
              fill:
                object.color !== undefined && typeof object.color !== 'string'
                  ? getPlatformColorDef(object.color, $themeStore.dark).icon
                  : getPlatformColorForTextDef(object.name, $themeStore.dark).icon
            }}
        size="small"
      />
    </div>
    <div class="project-name" data-id="project-overview-name">
      {#if joined}
        <NavLink app={trackerId} space={object._id} special="issues" noUnderline={false}>
          <span class="overflow-label">{object.name}</span>
        </NavLink>
      {:else}
        <span class="overflow-label">{object.name}</span>
      {/if}
      {#if object.archived}<Label label={presentation.string.Archived} />{/if}
      <span class="identifier">{object.identifier}</span>
      {#if object.private}
        <span class="private" use:tooltip={{ label: tracker.string.PrivateProject }}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 7V5a4 4 0 0 1 8 0v2m-9 0h10v7H3z" fill="none" stroke="currentColor" stroke-width="1.5" />
          </svg>
          <span class="sr-only"><Label label={tracker.string.PrivateProject} /></span>
        </span>
      {/if}
    </div>
  </div>
  {#if showDescription && object.description}
    <div class="description overflow-label">{object.description}</div>
  {/if}
</div>

<style lang="scss">
  .project-cell,
  .project-main,
  .project-name {
    display: flex;
    min-width: 0;
  }
  .project-cell {
    flex-direction: column;
    justify-content: center;
    gap: 0.125rem;
  }
  .project-main {
    align-items: center;
    gap: 0.5rem;
  }
  .favorite {
    flex-shrink: 0;
    margin-left: -0.375rem;
  }
  .project-icon {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 1.5rem;
    height: 1.5rem;
  }
  .project-name {
    flex: 1;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    font-weight: 500;
  }
  .project-name :global(a) {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .identifier {
    flex-shrink: 0;
    color: var(--theme-caption-color);
    font-size: 0.75rem;
    font-weight: 400;
  }
  .private {
    display: flex;
    flex-shrink: 0;
    color: var(--theme-caption-color);
  }
  .private svg {
    width: 0.875rem;
    height: 0.875rem;
  }
  .description {
    margin-left: 4.25rem;
    color: var(--theme-caption-color);
    font-size: 0.75rem;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
</style>
