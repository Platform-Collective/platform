<!--
// Copyright © 2024 Hardcore Engineering Inc.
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
  import { Asset, getEmbeddedLabel, IntlString, translateCB } from '@hcengineering/platform'
  import { createEventDispatcher } from 'svelte'
  import ui from '../plugin'

  import {
    AnySvelteComponent,
    Icon,
    IconClose,
    IconMoreH,
    Label,
    languageStore,
    tooltip,
    viewportStore
  } from '../index'

  export let label: string | undefined = undefined
  export let labelIntl: IntlString | undefined = undefined
  export let boldLabel: string | undefined = undefined
  export let boldLabelIntl: IntlString | undefined = undefined
  export let highlighted: boolean = false
  export let icon: Asset | AnySvelteComponent | undefined = undefined
  export let iconProps: Record<string, any> | undefined = undefined
  export let maxSize: string | undefined = undefined
  export let orientation: 'horizontal' | 'vertical' = 'horizontal'
  export let kind: 'primary' | 'secondary' = 'primary'
  export let canClose = true
  export let readonly = false
  export let hasMenu = false

  let closeLabel = ''
  let menuLabel = ''
  $: translateCB(ui.string.Close, {}, $languageStore, (value) => {
    closeLabel = value
  })
  $: translateCB(ui.string.ShowMore, {}, $languageStore, (value) => {
    menuLabel = value
  })

  const dispatch = createEventDispatcher<{ contextmenu: MouseEvent, close: void }>()

  function handleContextMenu(e: MouseEvent): void {
    if (readonly) return
    e.preventDefault()
    e.stopPropagation()
    dispatch('contextmenu', e)
  }
</script>

<div
  class="container main flex-between flex-gap-2 {orientation} {kind}"
  style:max-width={orientation === 'horizontal' ? maxSize : 'auto'}
  style:max-height={orientation === 'vertical' ? maxSize : 'auto'}
  class:active={highlighted}
  class:compact={$viewportStore.compact}
  use:tooltip={{ label: label ? getEmbeddedLabel(label) : labelIntl, direction: 'bottom' }}
>
  <slot name="prefix" />

  <button type="button" class="select" aria-pressed={highlighted} on:click on:contextmenu={handleContextMenu}>
    {#if icon}
      <span class="icon {orientation}">
        <Icon {icon} size="x-small" {iconProps} />
      </span>
    {/if}

    <span class="overflow-label flex-grow">
      {#if label}
        {label}
      {:else if labelIntl}
        <Label label={labelIntl} />
      {/if}
      {#if boldLabel}
        <span class="label">
          {boldLabel}
        </span>
      {:else if boldLabelIntl}
        <span class="label">
          <Label label={boldLabelIntl} />
        </span>
      {/if}
    </span>
  </button>
  {#if hasMenu && !readonly}
    <button type="button" class="action" aria-label={menuLabel} on:click={(event) => dispatch('contextmenu', event)}
      ><Icon icon={IconMoreH} size="x-small" /></button
    >
  {/if}
  {#if canClose && !readonly}
    <div class="close-button">
      <button type="button" class="action" aria-label={closeLabel} on:click={() => dispatch('close')}
        ><Icon icon={IconClose} size="x-small" /></button
      >
    </div>
  {/if}
  <slot name="postfix" />
</div>

<style lang="scss">
  .close-button {
    display: flex;
  }
  .select,
  .action {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .select {
    flex: 1;
    min-width: 0;
    text-align: start;
    writing-mode: inherit;
  }
  .action {
    min-width: 20px;
    min-height: 20px;
    writing-mode: horizontal-tb;
  }
  button:focus-visible {
    outline: 2px solid var(--global-focus-BorderColor);
    outline-offset: -2px;
  }
  .container.compact {
    height: auto;
    width: auto;
    min-width: 46px;
    min-height: 46px;
    padding: 0;
    .select,
    .action {
      min-width: 44px;
      min-height: 44px;
    }
    &.horizontal {
      height: auto;
      padding: 0;
    }
    &.vertical {
      flex-direction: column;
      padding: 0;
    }
  }
  .container {
    font-weight: 500;
    font-size: 0.75rem;
    border: 1px solid transparent;
    border-radius: 0.25rem;
    cursor: pointer;
    overflow: hidden;
    color: var(--theme-content-color);

    &.primary {
      background-color: var(--theme-button-pressed);
    }

    &.secondary {
      border-color: var(--highlight-select-border);
    }

    &.horizontal {
      padding: 0.125rem 0.125rem 0.125rem 0.5rem;
      height: 1.75rem;
      min-height: 1.75rem;
      min-width: 4rem;
    }

    &.vertical {
      padding: 0.5rem 0.125rem 0.125rem 0.125rem;
      width: 1.75rem;
      min-height: 4rem;
      writing-mode: vertical-rl;
      text-orientation: sideways;
    }

    .label {
      font-weight: 700;
      color: var(--theme-caption-color);
    }

    &.main {
      &.horizontal {
        padding-right: 0.25rem;
      }

      &.vertical {
        padding-bottom: 0.25rem;
      }
    }

    &:hover {
      &.primary {
        background-color: var(--theme-button-hovered);
        border-color: var(--theme-navpanel-divider);
      }

      &.secondary {
        border-color: var(--highlight-select-border);
      }
    }

    &.active {
      position: relative;
      display: flex;
      align-items: center;
      cursor: default;
      background-color: var(--highlight-select);
      border-color: var(--highlight-select-border);

      &:hover {
        background-color: var(--highlight-select);
        border-color: var(--highlight-select-border);
      }
    }

    .icon {
      writing-mode: initial;
      text-orientation: initial;
      margin: 0;
      &.vertical {
        transform: rotate(90deg);
        text-orientation: upright;
      }
    }
  }
</style>
