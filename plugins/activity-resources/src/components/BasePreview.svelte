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
  import { getContext } from 'svelte'
  import { readable, type Readable } from 'svelte/store'
  import { ComponentExtensions, getClient, LiteMessageViewer } from '@hcengineering/presentation'
  import { Person } from '@hcengineering/contact'
  import { Avatar, getPersonByPersonId, getPersonByPersonIdCb, SystemAvatar } from '@hcengineering/contact-resources'
  import core, { PersonId, Doc, Timestamp } from '@hcengineering/core'
  import { Icon, Label, resizeObserver, TimeSince, tooltip } from '@hcengineering/ui'
  import { Asset, getEmbeddedLabel, IntlString } from '@hcengineering/platform'
  import activity, { ActivityMessage, ActivityMessagePreviewType } from '@hcengineering/activity'
  import { classIcon, DocNavLink } from '@hcengineering/view-resources'
  import { markupToText } from '@hcengineering/text'
  import { activityPreviewSenderFallback, type ActivityPreviewSenderFallback } from '../types'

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
  let lookupVersion = 0

  const previewSender =
    getContext<Readable<ActivityPreviewSenderFallback | undefined>>(activityPreviewSenderFallback) ??
    readable(undefined)

  $: senderFallback =
    headerObject === undefined && $previewSender?.messageId === message?._id ? $previewSender?.label : undefined
  $: hasSenderFallback = senderFallback !== undefined
  $: visiblePerson = !hasSenderFallback || person?.name.trim() ? person : undefined

  $: isCompact = width < limit
  $: updatePerson(type === 'full' ? account : undefined, hasSenderFallback)

  function updatePerson(account: PersonId | undefined, hasSenderFallback: boolean): void {
    const version = ++lookupVersion
    if (account === undefined || hasSenderFallback) person = undefined
    if (account === undefined) return

    const report = (result: Readonly<Person> | null): void => {
      if (version === lookupVersion) person = result ?? undefined
    }
    if (hasSenderFallback) {
      void getPersonByPersonId(account).then(report, () => report(null))
    } else {
      getPersonByPersonIdCb(account, report)
    }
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
  } else if (visiblePerson !== undefined) {
    tooltipLabel = getEmbeddedLabel(visiblePerson.name)
  } else if (senderFallback !== undefined) {
    tooltipLabel = senderFallback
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
      <div class="header" class:withSenderFallback={hasSenderFallback}>
        <span class="icon" use:tooltip={{ label: tooltipLabel }}>
          {#if headerObject}
            <Icon icon={headerIcon ?? classIcon(client, headerObject._class) ?? activity.icon.Activity} size="small" />
          {:else if visiblePerson}
            <Avatar size="card" person={visiblePerson} name={visiblePerson.name} />
          {:else}
            <SystemAvatar size="card" />
          {/if}
        </span>

        {#if !isCompact || hasSenderFallback}
          {#if headerObject}
            <DocNavLink object={headerObject} colorInherit>
              <Label
                label={header ?? client.getHierarchy().getClass(headerObject._class).label}
                params={headerParams}
              />
            </DocNavLink>
          {:else if hasSenderFallback}
            <span class="overflow-label">
              {#if visiblePerson}
                <ComponentExtensions
                  extension={activity.extension.ActivityEmployeePresenter}
                  props={{ person: visiblePerson }}
                />
              {:else if senderFallback !== undefined}
                <Label label={senderFallback} />
              {/if}
            </span>
          {:else if visiblePerson}
            <ComponentExtensions
              extension={activity.extension.ActivityEmployeePresenter}
              props={{ person: visiblePerson }}
            />
          {:else}
            <Label label={core.string.System} />
          {/if}
        {/if}
      </div>
      •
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

  .withSenderFallback {
    min-width: 0;
    max-width: 60%;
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
</style>
