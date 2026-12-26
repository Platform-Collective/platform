<!--
// Copyright © 2023 Hardcore Engineering Inc.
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
  import activity, {
    ActivityMessage,
    ActivityMessageViewlet,
    ActivityMessageViewType,
    DisplayActivityMessage
  } from '@hcengineering/activity'
  import { Person } from '@hcengineering/contact'
  import { Avatar, SystemAvatar } from '@hcengineering/contact-resources'
  import core, { Ref, type SocialId } from '@hcengineering/core'
  import notification from '@hcengineering/notification'
  import { Asset } from '@hcengineering/platform'
  import { ComponentExtensions, getClient } from '@hcengineering/presentation'
  import { Action, Icon, Label, TimeSince } from '@hcengineering/ui'
  import { Action as ViewAction } from '@hcengineering/view'
  import { getActions, restrictionStore, showMenu } from '@hcengineering/view-resources'

  import { clearMessageInLocation, savedMessagesStore } from '../../activity'
  import { MessageInlineAction } from '../../types'
  import type { ActivityMessagePresentation } from '../../types'
  import ActivityMessageActions from '../ActivityMessageActions.svelte'
  import MessageTimestamp from '../MessageTimestamp.svelte'
  import ReactionsPresenter from '../reactions/ReactionsPresenter.svelte'
  import Replies from '../Replies.svelte'
  import ActivityMessagePresenter from './ActivityMessagePresenter.svelte'
  import ActivityReplies from './ActivityReplies.svelte'
  import InlineAction from './InlineAction.svelte'

  export let message: DisplayActivityMessage
  export let presentation: ActivityMessagePresentation = 'default'
  export let isEvent = false
  export let eventIcon: Asset = activity.icon.Activity
  export let parentMessage: DisplayActivityMessage | undefined = undefined

  export let viewlet: ActivityMessageViewlet | undefined = undefined
  export let person: Person | undefined = undefined
  export let socialId: SocialId | undefined = undefined
  export let actions: Action[] = []
  export let showNotify: boolean = false
  export let isHighlighted: boolean = false
  export let isSelected: boolean = false
  export let shouldScroll: boolean = false
  export let embedded: boolean = false
  export let withActions: boolean = true
  export let showEmbedded = false
  export let hideFooter = false
  export let skipLabel = false
  export let hoverable = true
  export let pending = false
  export let stale = false
  export let hoverStyles: 'filledHover' | 'none' = 'filledHover'
  export let showDatePreposition = false
  export let type: ActivityMessageViewType = 'default'
  export let inlineActions: MessageInlineAction[] = []
  export let excludedActions: Ref<ViewAction>[] = []
  export let readonly: boolean = false
  export let onClick: (() => void) | undefined = undefined
  export let onReply: ((message: ActivityMessage) => void) | undefined = undefined
  export let embeddedActions: boolean = false

  export let socialIcon: Asset | undefined = undefined

  const client = getClient()

  let menuActions: ViewAction[] = []

  let element: HTMLDivElement | undefined = undefined
  let isActionsOpened = false

  let isSaved = false

  savedMessagesStore.subscribe((saved) => {
    isSaved = saved.some((savedMessage) => savedMessage.attachedTo === message._id)
  })

  $: withActions &&
    getActions(client, message, activity.class.ActivityMessage).then((res) => {
      menuActions = res
    })

  function scrollToMessage(): void {
    if (element != null && shouldScroll) {
      element.scrollIntoView({ behavior: 'auto', block: 'end' })
      shouldScroll = false
    }
  }

  $: if (element != null && shouldScroll) {
    setTimeout(scrollToMessage, 100)
  }

  function handleActionsOpened(): void {
    isActionsOpened = true
  }

  function handleActionsClosed(): void {
    isActionsOpened = false
  }

  function handleAnimationEnd(event: AnimationEvent): void {
    const name = event.animationName.split('-').pop()
    if (name === 'highlight') {
      clearMessageInLocation()
    }
  }

  $: key = parentMessage != null ? `${message._id}_${parentMessage._id}` : message._id

  $: isHidden = !!viewlet?.onlyWithParent && parentMessage === undefined
  $: withActionMenu = withActions && !embedded && (actions.findIndex((a) => !a.inline) >= 0 || menuActions.length > 0)

  $: readonly = readonly || $restrictionStore.disableComments

  function canDisplayShort(type: ActivityMessageViewType, isSaved: boolean): boolean {
    return type === 'short' && !isSaved && (message.replies ?? 0) === 0
  }

  $: isShort = presentation === 'default' && canDisplayShort(type, isSaved)
  $: isCard = presentation === 'activity' && !isEvent && !embedded
  $: isReply = presentation === 'reply' && !embedded
  $: isTimelineEvent = presentation === 'activity' && isEvent && !embedded

  function isInside(x: number, y: number, rect: DOMRect): boolean {
    return x >= rect.left && y >= rect.top && x <= rect.right && y <= rect.bottom
  }

  function isTextClicked(element: HTMLElement | null, x: number, y: number): boolean {
    if (element == null) {
      return false
    }

    const nodes = element.childNodes
    const range = document.createRange()

    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]

      if (node.nodeType !== Node.TEXT_NODE && node.nodeType !== Node.ELEMENT_NODE) continue

      range.selectNodeContents(node)

      if (isInside(x, y, range.getBoundingClientRect())) {
        return true
      }
    }
    return false
  }

  function handleContextMenu(event: MouseEvent): void {
    if (readonly) return
    const showCustomPopup = !isTextClicked(event.target as HTMLElement, event.clientX, event.clientY)
    if (showCustomPopup) {
      const overrides = onReply ? new Map([[activity.action.Reply, onReply]]) : new Map()
      showMenu(
        event,
        { object: message, baseMenuClass: activity.class.ActivityMessage, excludedActions, overrides },
        () => {
          isActionsOpened = false
        }
      )
      isActionsOpened = true
    }
  }
</script>

{#if !isHidden}
  {#key key}
    <!-- svelte-ignore a11y-no-static-element-interactions -->
    <!-- svelte-ignore a11y-click-events-have-key-events -->
    <div
      bind:this={element}
      id={message._id}
      class="activityMessage clear-mins"
      class:card={isCard}
      class:reply={isReply}
      class:timeline-event={isTimelineEvent}
      class:clickable={!!onClick}
      class:highlighted={isHighlighted}
      class:selected={isSelected}
      class:hoverable
      class:embedded
      class:actionsOpened={isActionsOpened}
      class:filledHover={hoverStyles === 'filledHover' && presentation === 'default'}
      class:stale
      on:click={onClick}
      on:contextmenu={handleContextMenu}
      on:animationend={handleAnimationEnd}
    >
      {#if showNotify && !embedded && !isShort}
        <div class="notify" />
      {/if}
      {#if embedded}
        <div class="embeddedMarker" />
      {:else if isShort}
        <span class="text-sm lower time">
          <MessageTimestamp date={message.createdOn ?? message.modifiedOn} shortTime />
        </span>
      {:else}
        <div class="avatar mt-1 relative flex-no-shrink">
          {#if isTimelineEvent}
            <Icon icon={eventIcon} size="small" />
          {:else if $$slots.icon}
            <slot name="icon" />
          {:else if person}
            <Avatar size={isCard || isReply ? 'x-small' : 'medium'} {person} name={person.name} showPreview />
          {:else}
            <SystemAvatar size={isCard || isReply ? 'x-small' : 'medium'} />
          {/if}
          {#if isSaved}
            <div class="saveMarker">
              <Icon icon={activity.icon.BookmarkFilled} size="xx-small" />
            </div>
          {/if}
          {#if socialIcon}
            <div class="socialIcon">
              <Icon icon={socialIcon} size="x-small" />
            </div>
          {/if}
        </div>
      {/if}
      <div class="flex-col w-full clear-mins message-content">
        {#if !isShort}
          <div class="header clear-mins">
            {#if person}
              <div class="username">
                <ComponentExtensions extension={activity.extension.ActivityEmployeePresenter} props={{ person }} />
              </div>
              {#if socialId !== undefined}
                ({socialId.type})
              {/if}
            {:else}
              <div class="strong">
                <Label label={core.string.System} />
              </div>
            {/if}

            {#if !skipLabel}
              <slot name="header" />
            {/if}

            {#if !skipLabel && showDatePreposition}
              <span class="text-sm lower">
                <Label label={activity.string.At} />
              </span>
            {/if}

            <span class="text-sm lower timestamp">
              {#if presentation === 'default'}
                <MessageTimestamp date={message.createdOn ?? message.modifiedOn} />
              {:else}
                <TimeSince value={message.createdOn ?? message.modifiedOn} />
              {/if}
            </span>
            {#if message.editedOn}
              <span class="text-sm lower">(<Label label={notification.string.Edited} />)</span>
            {/if}

            {#if withActions && inlineActions.length > 0 && !readonly}
              <div class="flex-presenter flex-gap-2 ml-2">
                {#each inlineActions as item}
                  <InlineAction {item} />
                {/each}
              </div>
            {/if}
          </div>
        {/if}

        {#if presentation === 'default'}
          <slot name="content" {readonly} />

          {#if !hideFooter}
            <Replies {embedded} object={message} {onReply} />
          {/if}
          <ReactionsPresenter object={message} {readonly} />
          {#if parentMessage && showEmbedded}
            <div class="mt-2" />
            <ActivityMessagePresenter value={parentMessage} embedded hideFooter withActions={false} />
          {/if}
        {:else}
          <div class="message-body clear-mins">
            <div class="message-content-box">
              <slot name="content" {readonly} />
            </div>

            {#if !hideFooter}
              <Replies {embedded} object={message} {onReply} />
            {/if}
            <ReactionsPresenter object={message} {readonly} />
            {#if parentMessage && showEmbedded}
              <div class="mt-2" />
              <ActivityMessagePresenter value={parentMessage} embedded hideFooter withActions={false} />
            {/if}
            {#if isCard && !hideFooter && (message.replies ?? 0) > 0}
              <ActivityReplies {message} {readonly} {onReply} />
            {/if}
          </div>
        {/if}
      </div>

      {#if withActions && !readonly}
        <div
          class="actions"
          class:embedded={embeddedActions}
          class:pending
          class:opened={isActionsOpened}
          class:isShort
        >
          <ActivityMessageActions
            {message}
            {actions}
            {withActionMenu}
            {excludedActions}
            {onReply}
            onOpen={handleActionsOpened}
            onClose={handleActionsClosed}
          />
        </div>
      {/if}
    </div>
  {/key}
{/if}

<style lang="scss">
  @keyframes highlight {
    50% {
      background-color: var(--global-ui-hover-highlight-BackgroundColor);
    }
  }

  .activityMessage {
    position: relative;
    display: flex;
    flex-shrink: 0;
    padding: 0.5rem 1rem;
    gap: 1rem;
    //overflow: hidden;
    border: 1px solid transparent;
    border-radius: 0.25rem;
    width: 100%;
    user-select: text;

    &.clickable {
      cursor: pointer;
    }

    &.highlighted {
      animation: highlight 3000ms ease-in-out;
    }

    &.selected {
      background-color: var(--global-ui-highlight-BackgroundColor);
    }

    &.embedded {
      padding: 0.75rem 0 0 0;
      gap: 0.25rem;
      border-radius: 0;
    }

    .actions {
      position: absolute;
      visibility: hidden;
      top: -0.75rem;
      right: 0.75rem;

      &.embedded {
        top: 0.25rem;
        right: 0.25rem;
      }

      &.opened:not(.pending) {
        visibility: visible;
      }
      &.isShort {
        top: -1.875rem;
      }
    }

    &:hover > .actions {
      &:not(.pending) {
        visibility: visible;
      }
    }

    &:hover > .time {
      visibility: visible;
    }

    .time {
      display: flex;
      justify-content: end;
      width: 2.5rem;
      min-width: 2.5rem;
      visibility: hidden;
      margin-top: 0.125rem;
    }

    &.actionsOpened {
      &.filledHover {
        background-color: var(--global-ui-BackgroundColor);
      }
    }

    &.hoverable {
      &:hover:not(.embedded) {
        &.filledHover {
          background-color: var(--global-ui-BackgroundColor);
        }
      }
    }

    &.stale {
      opacity: 0.5;
    }
  }

  .avatar {
    width: 2.5rem;
    height: 2.5rem;
  }

  .header {
    display: flex;
    align-items: baseline;
    font-size: 0.875rem;
    color: var(--global-secondary-TextColor);
    margin-bottom: 0.25rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;

    span {
      margin-left: 0.25rem;
      font-weight: 400;
      line-height: 1.25rem;
    }
  }

  .notify {
    position: absolute;
    top: 0.5rem;
    left: 0.25rem;
    height: 0.5rem;
    width: 0.5rem;
    background-color: var(--global-higlight-Color);
    border-radius: 50%;
  }

  .embeddedMarker {
    width: 0.25rem;
    border-radius: 0.5rem;
    background: var(--global-ui-highlight-BackgroundColor);
  }

  .saveMarker {
    position: absolute;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 1.25rem;
    height: 1.25rem;
    padding: var(--spacing-1);
    border-radius: 50%;
    background:
      linear-gradient(0deg, var(--button-primary-BackgroundColor), var(--button-primary-BackgroundColor)),
      linear-gradient(0deg, var(--global-ui-BackgroundColor), var(--global-ui-BackgroundColor));
    border: 1px solid var(--global-ui-BackgroundColor);
    top: -0.5rem;
    left: -0.5rem;
    color: var(--white-color);
  }

  .message-content {
    height: max-content;
    flex-shrink: 1;
    padding: 0;
  }

  .socialIcon {
    position: absolute;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 1.25rem;
    height: 1.25rem;
    padding: var(--spacing-1);
    border-radius: 50%;
    background: var(--theme-bg-color);
    border: 1px solid var(--global-ui-BorderColor);
    bottom: -0.375rem;
    right: -0.375rem;
    color: var(--content-color);
  }

  .username {
    font-weight: 500;
    margin-right: 0.25rem;
  }

  .message-body {
    display: contents;
  }

  .message-content-box {
    position: relative;
    min-width: 0;
  }

  .activityMessage.card,
  .activityMessage.reply {
    display: grid;
    grid-template-columns: 2.75rem minmax(0, 1fr) auto;
    align-items: center;
    gap: 0;
    padding: 0;

    > .avatar {
      grid-column: 1;
      grid-row: 1;
      width: 1.5rem;
      height: 1.5rem;
      margin: 0.5rem 0;
      margin-inline-start: 0.75rem;
    }

    > .message-content {
      display: contents;

      > .header {
        grid-column: 2;
        grid-row: 1;
        flex-wrap: wrap;
        align-items: center;
        margin: 0;
        padding: 0.5rem 0;
        white-space: normal;
        overflow-wrap: anywhere;
      }

      > .message-body {
        display: block;
        grid-column: 1 / -1;
        grid-row: 2;
        padding: 0.75rem;
      }
    }

    > .actions {
      position: static;
      grid-column: 3;
      grid-row: 1;
      margin: 0.375rem 0.5rem;
    }

    > .actions:not(.pending) {
      // Preserve keyboard access and the reserved grid space without leaving an invisible pointer target.
      visibility: visible;
      opacity: 0;
      pointer-events: none;
    }

    &:hover:not(:has(.reply:hover)) > .actions:not(.pending),
    &:focus-within:not(:has(.reply:focus-within)) > .actions:not(.pending),
    &.actionsOpened > .actions:not(.pending) {
      opacity: 1;
      pointer-events: auto;
    }

    @media (hover: none) {
      > .actions:not(.pending) {
        opacity: 1;
        pointer-events: auto;
      }
    }
  }

  .activityMessage.card {
    margin: 0.5rem 0;
    border-color: var(--global-ui-BorderColor);
    border-radius: 0.5rem;
    background-color: var(--global-surface-01-BackgroundColor);

    > .message-content > .message-body {
      border-top: 1px solid var(--global-ui-BorderColor);
      border-radius: 0 0 0.5rem 0.5rem;
      background-color: var(--global-surface-02-BackgroundColor);
    }

    &.highlighted > .message-content > .message-body {
      animation: highlight 3000ms ease-in-out;
    }

    &.selected > .message-content > .message-body {
      background-color: var(--global-ui-highlight-BackgroundColor);
    }

    &.hoverable:hover,
    &.actionsOpened {
      background-color: var(--global-surface-01-BackgroundColor);
    }
  }

  .activityMessage.reply {
    border: 0;
    border-radius: 0;
    grid-template-columns: 2rem minmax(0, 1fr) auto;

    > .avatar {
      margin-inline-start: 0;
    }

    > .message-content > .message-body {
      padding: 0 0 0.75rem;
      padding-inline-start: 2rem;
    }
  }

  @media (hover: none) and (max-width: 480px) {
    .activityMessage.card,
    .activityMessage.reply {
      > .message-content {
        > .header {
          grid-column: 2 / -1;
          padding-inline-end: 0.5rem;

          > :global(span[title]),
          > :global(span.header) {
            max-width: calc(100% - 0.25rem);
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
          }

          > :global(span[title]) {
            display: flex;
          }

          > :global(span[title] > *) {
            max-width: 100%;
          }

          > :global(span.header) {
            display: block;
          }

          > :global(span.header > * + *) {
            margin-inline-start: var(--spacing-0_5);
          }
        }

        > .message-body {
          grid-row: 3;
        }
      }

      > .actions {
        grid-column: 1 / -1;
        grid-row: 2;
        justify-self: end;

        &.pending,
        &:not(:has(button)) {
          display: none;
        }
      }
    }
  }

  .activityMessage.timeline-event {
    display: grid;
    grid-template-columns: 1.5rem minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.5rem;
    min-height: 2.5rem;
    padding: 0.375rem 0.75rem;
    border: 0;
    border-radius: 0;

    > .avatar {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 1.5rem;
      height: 1.5rem;
      margin: 0;
      border-radius: 50%;
      color: var(--global-secondary-TextColor);
      background-color: var(--global-surface-02-BackgroundColor);
    }

    > .message-content {
      flex-direction: row;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.25rem 0.5rem;
      font-size: 0.875rem;

      > .header {
        margin: 0;
      }

      > .message-body {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.25rem 0.5rem;
        order: 1;
      }
    }

    > .actions {
      position: static;
    }

    &:focus-within > .actions:not(.pending) {
      visibility: visible;
    }
  }
</style>
