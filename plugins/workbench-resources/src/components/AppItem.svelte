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
  import type { Asset, IntlString } from '@hcengineering/platform'
  import type { AnySvelteComponent } from '@hcengineering/ui'
  import { Icon, Label, Loading, tooltip } from '@hcengineering/ui'

  export let label: IntlString
  export let icon: Asset | AnySvelteComponent
  export let selected: boolean = false
  export let size: 'small' | 'medium' | 'large' = 'large'
  export let kind: 'default' | 'positive' | 'negative' | 'warning' | 'accented' = 'default'
  export let loading: boolean = false
  export let disabled: boolean = false
  export let notify: boolean = false
  export let navigator: boolean = false
  export let dataId: string | undefined = undefined
  export let tooltipLabel: IntlString | undefined = undefined

  $: disabledReason = disabled ? tooltipLabel : undefined
  $: descriptionId = disabledReason === undefined ? undefined : `app-${label}-description`

  function clickHandler(event: MouseEvent): void {
    if (loading || disabled) {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
  }
</script>

<button
  class="app {size} {kind}"
  class:loading
  class:disabled
  class:selected
  class:navigator
  id={'app-' + label}
  data-id={dataId}
  disabled={loading}
  aria-disabled={loading || disabled}
  aria-describedby={descriptionId}
  use:tooltip={{ label: tooltipLabel ?? label, aria: disabledReason === undefined, focus: true }}
  on:click={clickHandler}
  on:click
>
  {#if loading}
    <Loading />
  {:else}
    <div class="flex-center icon-container" class:noty={notify}>
      <Icon {icon} size={size === 'small' ? 'small' : 'medium'} />
    </div>
    {#if notify}<div class="marker" />{/if}
  {/if}
  {#if disabledReason !== undefined}
    <span class="app-label"><Label {label} /></span>
  {/if}
</button>
{#if disabledReason !== undefined}
  <span id={descriptionId} class="app-description"><Label label={disabledReason} /></span>
{/if}

<style lang="scss">
  .app {
    position: relative;
    flex-shrink: 0;
    padding: 0;
    background-color: transparent;
    border: 1px solid transparent;
    border-radius: 0.25rem;
    cursor: pointer;
    outline: none;

    &:disabled,
    &[aria-disabled='true'] {
      cursor: default;
      opacity: 0.5;
    }

    &.large {
      width: 2.25rem;
      height: 2.25rem;
    }
    &.medium {
      width: 2rem;
      height: 2rem;
    }
    &.small,
    &.small .icon-container {
      width: calc(var(--status-bar-normal-height) - 8px);
      height: calc(var(--status-bar-normal-height) - 8px);
      border-radius: 0.25rem;
    }
    &.small.selected {
      background-color: var(--theme-button-pressed);
    }

    .icon-container {
      width: 1.25rem;
      height: 1.25rem;
      color: var(--theme-navpanel-icons-color);
    }

    &:hover .icon-container {
      color: var(--theme-caption-color);
    }
    &:focus-visible {
      box-shadow: 0 0 0 2px var(--primary-button-outline);
      .icon-container {
        color: var(--theme-caption-color);
      }
    }

    &.selected {
      background-color: var(--theme-button-pressed);
      .icon-container {
        color: var(--theme-caption-color);
      }
    }
    &.navigator {
      border-color: var(--theme-button-border);
    }
    &.positive,
    &.positive.selected {
      background-color: var(--global-online-color);
    }
    &.negative,
    &.negative.selected {
      background-color: var(--button-negative-BackgroundColor);
    }
    &.warning,
    &.warning.selected {
      background-color: var(--theme-warning-color);
    }
    &.accented,
    &.accented.selected {
      background-color: var(--button-secondary-active-BackgroundColor);
    }
    &.positive .icon-container,
    &.negative .icon-container,
    &.warning .icon-container,
    &.accented .icon-container {
      color: var(--primary-button-color);
    }
  }

  .app-label,
  .app-description {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
  }

  .marker {
    position: absolute;
    top: 1.1rem;
    right: 0.375rem;
    width: 0.425rem;
    height: 0.425rem;
    border-radius: 50%;
    background-color: var(--highlight-red);
  }
</style>
