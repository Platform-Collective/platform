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
  import { ComponentExtensions, getClient, LiteMessageViewer } from '@hcengineering/presentation'
  import { Person } from '@hcengineering/contact'
  import { Avatar, getPersonByPersonIdCb, SystemAvatar } from '@hcengineering/contact-resources'
  import core, { PersonId, Doc, Timestamp } from '@hcengineering/core'
  import { Icon, Label, resizeObserver, TimeSince, tooltip } from '@hcengineering/ui'
  import { Asset, getEmbeddedLabel, IntlString } from '@hcengineering/platform'
  import activity, { ActivityMessage, ActivityMessagePreviewType } from '@hcengineering/activity'
  import { classIcon, DocNavLink } from '@hcengineering/view-resources'
  import { markupToText } from '@hcengineering/text'

  export let message: ActivityMessage | undefined = undefined
  export let text: string | undefined = undefined
  export let intlLabel: IntlString | undefined = undefined
  export let readonly = false
  export let type: ActivityMessagePreviewType = 'full'
  export let timestamp: Timestamp
  export let account: PersonId | undefined = undefined
  export let isCompact = false
  export let headerObject: Doc | undefined = undefined
  export let headerIcon: Asset | undefined = undefined
  export let header: IntlString | undefined = undefined
  export let headerParams: Record<string, any> = {}
  export let color: 'primary' | 'secondary' = 'primary'
  export let lower = false

  const client = getClient()
  const limit = 300
  const tooltipLimit = 512

  let isActionsOpened = false
  let person: Person | undefined = undefined

  let width: number

  $: isCompact = width < limit
  $: if (account !== undefined) {
    getPersonByPersonIdCb(account, (p) => {
      person = p ?? undefined
    })
  } else {
    person = undefined
  }

  export function onActionsOpened(): void {
    isActionsOpened = true
  }

  export function onActionsClosed(): void {
    isActionsOpened = false
  }
  let tooltipLabel: IntlString | undefined = undefined

  $: if (headerObject !== undefined) {
    tooltipLabel = header ?? client.getHierarchy().getClass(headerObject._class).label
  } else if (person !== undefined) {
    tooltipLabel = getEmbeddedLabel(person.name)
  } else {
    tooltipLabel = core.string.System
  }

  function getTooltipText(markup: string): string {
    const text = markupToText(markup)
    if (text.length > tooltipLimit) {
      return text.substring(0, tooltipLimit) + '...'
    }
    return text
  }
</script>

<!-- svelte-ignore a11y-no-static-element-interactions -->
<!-- svelte-ignore a11y-click-events-have-key-events -->
<div
  class="root"
  class:readonly
  class:compact={isCompact}
  class:contentOnly={type === 'content-only'}
  class:actionsOpened={isActionsOpened}
  use:resizeObserver={(element) => {
    width = element.clientWidth
  }}
  on:click
>
  <!--  on:contextmenu={(evt) => {-->
  <!--  showMenu(evt, { object: message, baseMenuClass: activity.class.ActivityMessage }, () => {-->
  <!--    isActionsOpened = false-->
  <!--  })-->
  <!--  isActionsOpened = true-->
  <!--}}-->
  <span class="left overflow-label">
    {#if type === 'full'}
      <div class="header">
        <span class="icon" use:tooltip={{ label: tooltipLabel }}>
          {#if headerObject}
            <Icon icon={headerIcon ?? classIcon(client, headerObject._class) ?? activity.icon.Activity} size="small" />
          {:else if person}
            <Avatar size="card" {person} name={person.name} />
          {:else}
            <SystemAvatar size="card" />
          {/if}
        </span>

        {#if !isCompact}
          {#if headerObject}
            <DocNavLink object={headerObject} colorInherit>
              <Label
                label={header ?? client.getHierarchy().getClass(headerObject._class).label}
                params={headerParams}
              />
            </DocNavLink>
          {:else if person}
            <ComponentExtensions extension={activity.extension.ActivityEmployeePresenter} props={{ person }} />
          {:else}
            <Label label={core.string.System} />
          {/if}
        {/if}
      </div>
      <span class="separator">•</span>
    {/if}

    {#if text || intlLabel}
      <span
        class="textContent overflow-label font-normal {color}"
        class:contentOnly={type === 'content-only'}
        class:lower
        use:tooltip={{ label: text ? getEmbeddedLabel(getTooltipText(text)) : intlLabel }}
      >
        {#if intlLabel}
          <Label label={intlLabel} />
        {/if}
        {#if text}
          <LiteMessageViewer message={text} />
        {/if}
      </span>
    {/if}

    <slot name="content" />
  </span>

  <!--{#if !readonly}-->
  <!--  <div class="actions" class:opened={isActionsOpened}>-->
  <!--    <slot name="actions" />-->
  <!--  </div>-->
  <!--{/if}-->

  <div class="right">
    <slot name="right" />
    {#if type === 'full'}
      <div class="time">
        <TimeSince value={timestamp} />
      </div>
    {/if}
  </div>
</div>

<style lang="scss">
  .root {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 2.375rem;
    color: var(--global-primary-TextColor);
    width: 100%;
    padding: 0 var(--spacing-0_5);
    padding-right: var(--spacing-0_75);
    padding-left: var(--spacing-1_25);
    position: relative;

    &.contentOnly {
      padding: 0;
      height: auto;
    }

    &.compact {
      height: auto;
      align-items: flex-start;

      .left {
        height: auto;
        flex-wrap: wrap;
      }

      .right {
        flex-shrink: 0;
      }

      .textContent {
        max-height: none;
        white-space: normal;
        overflow-wrap: anywhere;
      }
    }

    &.readonly {
      cursor: default;
    }

    .actions {
      position: absolute;
      visibility: hidden;
      top: -1.75rem;
      right: 0;

      &.opened {
        visibility: visible;
      }
    }

    .left {
      position: relative;
      height: 100%;
      display: flex;
      align-items: center;
      gap: var(--spacing-1);
    }

    .right {
      display: flex;
      align-items: center;
      gap: var(--spacing-1);
      margin-left: var(--spacing-0_5);
    }

    &:hover:not(.readonly) > .actions {
      visibility: visible;
    }

    &.actionsOpened {
      background-color: var(--global-ui-BackgroundColor);
    }
  }

  .header {
    display: flex;
    align-items: center;
    gap: var(--spacing-0_5);
    font-weight: 500;
    color: var(--global-primary-TextColor);
  }

  .icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 1.325rem;
    max-width: 1.325rem;
    min-width: 1.325rem;
  }

  .time {
    white-space: nowrap;
    color: var(--global-tertiary-TextColor);
  }

  .textContent {
    display: inline;
    overflow: hidden;
    max-height: 1.25rem;
    color: var(--global-primary-TextColor);

    &.secondary {
      color: var(--global-secondary-TextColor);
    }
    &.contentOnly {
      margin-left: 0;
    }
  }

  // Narrow screens: the sender and the timestamp share the first line, the excerpt takes up to two
  // lines below it and additional content continues below with the full width available.
  @media (max-width: 480px) {
    .root {
      height: auto;
      align-items: flex-start;

      .left {
        height: auto;
        flex-wrap: wrap;
      }

      .header {
        flex-shrink: 1;
        min-width: 0;
        overflow: hidden;

        // The sender yields to the timestamp instead of running into it.
        .icon + :global(*) {
          min-width: 0;
        }
      }

      .textContent {
        flex-basis: 100%;
        display: -webkit-box;
        overflow: hidden;
        max-height: none;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 2;
        white-space: normal;
        overflow-wrap: anywhere;
      }

      .right {
        flex-shrink: 0;
      }
    }

    // The first line keeps the height of the desktop row, so the sender and the timestamp stay aligned.
    .root:not(.compact):not(.contentOnly) {
      .header,
      .right {
        min-height: 2.375rem;
      }
    }

    // A compact row has no sender line and keeps its separator in front of the excerpt.
    .root:not(.compact) .separator {
      display: none;
    }
  }
</style>
