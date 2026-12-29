<!--
// Copyright © 2020 Anticrm Platform Contributors.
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
  import { createEventDispatcher, onDestroy, onMount } from 'svelte'
  import { generateId, Ref, Doc } from '@hcengineering/core'
  import ui from '../plugin'
  import { closePopup, showPopup } from '../popups'
  import { Action } from '../types'
  import Icon from './Icon.svelte'
  import Label from './Label.svelte'
  import MouseSpeedTracker from './MouseSpeedTracker.svelte'
  import { resizeObserver } from '../resize'

  export let actions: Action[] = []
  export let ctx: any = undefined
  export let popupCategory: Ref<Doc> | undefined = undefined
  export let addClass: string | undefined = undefined

  const dispatch = createEventDispatcher()
  const btns: HTMLElement[] = []
  let activeElement: HTMLElement
  let popup: HTMLElement
  let actionPopupTarget: HTMLElement | undefined
  const category = popupCategory || generateId()
  const nextCategory = generateId()

  function closeActionPopup(): void {
    actionPopupTarget = undefined
    closePopup(category)
  }

  const keyDown = (ev: KeyboardEvent): void => {
    if (ev.key === 'Tab') {
      dispatch('close')
      ev.preventDefault()
      ev.stopPropagation()
      return
    }

    const focused = document.activeElement
    if (!popup.contains(focused)) return

    const activeIndex = btns.indexOf(activeElement)
    const n = activeIndex >= 0 ? activeIndex : btns.findIndex((button) => button === focused)
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      const next = btns[n + (ev.key === 'ArrowDown' ? 1 : -1)] ?? btns[n]
      if (next instanceof HTMLElement) {
        activeElement = next
        next.focus()
      }
      ev.preventDefault()
      ev.stopPropagation()
    }
    if (ev.key === 'ArrowLeft') {
      dispatch('update', 'left')
      closeActionPopup()
      ev.preventDefault()
      ev.stopPropagation()
    }
    if (ev.key === 'ArrowRight') {
      dispatch('update', 'right')
      const action = actions[n]
      const target = btns[n]
      if (action !== undefined && target instanceof HTMLElement) showActionPopup(action, target)
      ev.preventDefault()
      ev.stopPropagation()
    }
  }

  onMount(() => {
    dispatch('update')
    if (btns[0]) {
      activeElement = btns[0]
      btns[0].focus()
    }
  })
  onDestroy(() => {
    closeActionPopup()
  })

  function showActionPopup(action: Action, target: HTMLElement, isPopupHidden?: boolean): void {
    if (actionPopupTarget === target && action.component !== undefined && !isPopupHidden) return
    closeActionPopup()
    closePopup(nextCategory)

    if (action.component !== undefined && !isPopupHidden) {
      actionPopupTarget = target
      showPopup(
        action.component,
        { ...action.props, popupCategory: nextCategory },
        { getBoundingClientRect: () => target.getBoundingClientRect(), kind: 'submenu' },
        (evt) => {
          dispatch('close')
        },
        (update) => {
          if (update === 'left') {
            closeActionPopup()
            target.focus()
          }
        },
        { category, overlay: false }
      )
    }
  }
  function activateTarget(action: Action, target: HTMLElement, isPopupHidden?: boolean): void {
    activeElement = target
    showActionPopup(action, target, isPopupHidden)
  }

  function hoverTarget(action: Action, target: HTMLElement, isPopupHidden?: boolean): void {
    if (!focusSpeed) return

    const focused = document.activeElement
    if (focused !== target && btns.some((button) => button === focused)) {
      target.focus({ preventScroll: true })
    }
    const canOpenSubmenu = action.component !== undefined && !isPopupHidden && actionPopupTarget !== target
    if (target !== activeElement || canOpenSubmenu) {
      activateTarget(action, target, isPopupHidden)
    }
  }
  export function clearFocus(): void {
    closeActionPopup()
    activeElement = popup
  }

  let focusSpeed: boolean = false

  $: popup?.focus()
</script>

<!-- svelte-ignore a11y-no-static-element-interactions -->
<div
  class="antiPopup{addClass ? ` ${addClass}` : ''}"
  use:resizeObserver={() => {
    dispatch('changeContent')
  }}
  on:keydown={keyDown}
>
  <MouseSpeedTracker bind:focusSpeed />
  <div class="ap-space x2" />
  <slot name="header" />
  <div class="ap-scroll">
    <div class="ap-box" bind:this={popup}>
      {#if actions.length === 0}
        <div class="p-6 error-color">
          <Label label={ui.string.NoActionsDefined} />
        </div>
      {/if}
      {#each actions as action, i}
        {#if i > 0 && actions[i - 1].group !== action.group}
          <span class="ap-menuItem separator" />
        {/if}
        {#if action.link}
          <a class="stealth" href={action.link}>
            <!-- svelte-ignore a11y-mouse-events-have-key-events -->
            <button
              bind:this={btns[i]}
              class="ap-menuItem flex-row-center withIcon w-full"
              class:hover={btns[i] === activeElement}
              on:mousemove={() => {
                hoverTarget(action, btns[i])
              }}
              on:click|preventDefault|stopPropagation={(evt) => {
                if (!action.inline) dispatch('close')
                action.action(ctx, evt)
              }}
            >
              {#if action.icon}<div class="icon mr-2"><Icon icon={action.icon} size={'small'} /></div>{/if}
              <span class="overflow-label pr-4 flex-grow"
                ><Label label={action.label} params={action.labelParams ?? {}} /></span
              >
            </button>
          </a>
        {:else if action.component !== undefined && !action.isSubmenuRightClicking}
          <!-- svelte-ignore a11y-mouse-events-have-key-events -->
          <button
            bind:this={btns[i]}
            class="ap-menuItem antiPopup-submenu withIconHover"
            class:hover={btns[i] === activeElement}
            on:mousemove={() => {
              hoverTarget(action, btns[i])
            }}
            on:click={() => {
              activateTarget(action, btns[i])
            }}
          >
            {#if action.icon}
              <div class="icon mr-2"><Icon icon={action.icon} size={'small'} /></div>
            {/if}
            <span class="overflow-label pr-4 flex-grow"
              ><Label label={action.label} params={action.labelParams ?? {}} /></span
            >
          </button>
        {:else}
          <!-- svelte-ignore a11y-mouse-events-have-key-events -->
          <button
            bind:this={btns[i]}
            class="ap-menuItem flex-row-center withIcon"
            class:hover={btns[i] === activeElement}
            on:mousemove={() => {
              hoverTarget(action, btns[i], action.isSubmenuRightClicking)
            }}
            on:click={(evt) => {
              if (!action.inline) dispatch('close')
              action.action(ctx, evt)
            }}
            on:contextmenu={(evt) => {
              if (action.component) {
                evt.preventDefault()
                showActionPopup(action, btns[i])
              }
            }}
          >
            {#if action.icon}
              <div class="icon mr-2"><Icon icon={action.icon} size={'small'} /></div>
            {/if}
            <span class="overflow-label pr-4 flex-grow"
              ><Label label={action.label} params={action.labelParams ?? {}} /></span
            >
          </button>
        {/if}
      {/each}
    </div>
  </div>
  <div class="ap-space x2" />
</div>
