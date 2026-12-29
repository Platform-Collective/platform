<!--
// Copyright © 2022 Hardcore Engineering Inc.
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
  import type {
    ActivityExtension,
    ActivityMessage,
    ActivityReference,
    DisplayActivityMessage,
    WithReferences
  } from '@hcengineering/activity'
  import { Class, Doc, getCurrentAccount, Ref, SortingOrder } from '@hcengineering/core'
  import { createQuery, getClient } from '@hcengineering/presentation'
  import { Grid, Label, location, Section, Spinner } from '@hcengineering/ui'
  import { onDestroy, onMount, tick } from 'svelte'

  import { editingMessageStore, messageInFocus } from '../activity'
  import activity from '../plugin'
  import { combineActivityMessages, sortActivityMessages } from '../activityMessagesUtils'
  import { canGroupMessages, getActivityNewestFirst, getMessageFromLoc, getSpace } from '../utils'
  import { activityMessageIncludesId, buildActivityRows, type ActivityRow } from '../activity-run-utils'
  import ActivityChangeRun from './ActivityChangeRun.svelte'
  import ActivityFeedMessage from './ActivityFeedMessage.svelte'
  import ActivityExtensionComponent from './ActivityExtension.svelte'
  import ActivityFilter from './ActivityFilter.svelte'
  import { Analytics } from '@hcengineering/analytics'

  export let object: WithReferences<Doc>
  export let showCommenInput: boolean = true
  export let transparent: boolean = false
  export let focusIndex: number = -1
  export let boundary: HTMLElement | undefined = undefined

  const client = getClient()
  const hierarchy = client.getHierarchy()
  const activityMessagesQuery = createQuery()
  const refsQuery = createQuery()

  let extensions: ActivityExtension[] = []

  let filteredMessages: DisplayActivityMessage[] = []
  let activityRows: ActivityRow[] = []
  let runOwner = object._id
  const expandedPreferenceKey = `activity-change-runs-expanded:${getCurrentAccount().uuid}`
  let expandedByDefault = readExpandedPreference()
  let runOverrides = new Map<string, boolean>()
  let scrollRequest = 0
  let allMessages: ActivityMessage[] = []
  let messages: ActivityMessage[] = []
  let refs: ActivityReference[] = []

  let isMessagesLoading = false
  let isRefsLoading = true

  let activityBox: HTMLElement | undefined
  let selectedMessageId: Ref<ActivityMessage> | undefined = undefined

  let shouldScroll = true
  let isAutoScroll = false
  let prevScrollTimestamp = 0
  let timer: any

  let prevContainerHeight = -1
  let prevContainerWidth = -1

  const unsubscribe = messageInFocus.subscribe((id) => {
    if (id !== undefined) {
      selectedMessageId = id
      shouldScroll = true
      void scrollToMessage(id)
      messageInFocus.set(undefined)
    }
  })

  const unsubscribeLocation = location.subscribe((loc) => {
    const id = getMessageFromLoc(loc)

    if (id === undefined) {
      boundary?.scrollTo({ top: 0 })
      selectedMessageId = undefined
      scrollRequest++
    }

    messageInFocus.set(id)
  })

  onMount(() => {
    if (!boundary) {
      return
    }

    boundary.addEventListener('wheel', () => {
      shouldScroll = false
    })

    boundary.addEventListener('scroll', (a) => {
      const diff = a.timeStamp - prevScrollTimestamp

      if (!isAutoScroll) {
        shouldScroll = false
      }

      isAutoScroll = isAutoScroll ? diff < 100 || prevScrollTimestamp === 0 : false
      prevScrollTimestamp = a.timeStamp
    })
  })

  onDestroy(() => {
    unsubscribe()
    unsubscribeLocation()
    scrollRequest++
    clearTimeout(timer)
  })

  function restartAnimation(el: HTMLElement): void {
    el.style.animation = 'none'
    el.focus()
    el.style.animation = ''
  }

  function tryScrollToMessage(delay: number = 100): void {
    if (timer) {
      clearTimeout(timer)
    }
    timer = setTimeout(() => {
      void scrollToMessage(selectedMessageId)
    }, delay)
  }

  async function scrollToMessage(id?: Ref<ActivityMessage>, withoutAnimation?: boolean): Promise<void> {
    if (!id || boundary == null || activityBox == null) {
      return
    }

    const request = ++scrollRequest
    const box = activityBox
    const displayed = filteredMessages.find((message) => activityMessageIncludesId(message, id))
    const targetId = displayed?._id ?? id
    const run = activityRows.find(
      (row) => row.kind === 'run' && row.messages.some((message) => message._id === targetId)
    )
    if (run?.kind === 'run' && !runExpanded(run.key, runOverrides, expandedByDefault)) {
      setRunExpanded(run.key, true)
      await tick()
      if (request !== scrollRequest || activityBox !== box) return
    }

    const msgElement = box.getElementsByClassName('activityMessage').namedItem(targetId)
    if (!(msgElement instanceof HTMLElement)) {
      if (displayed !== undefined) tryScrollToMessage()
      return
    }

    shouldScroll = true
    isAutoScroll = true
    prevScrollTimestamp = 0

    if (withoutAnimation !== true) {
      restartAnimation(msgElement)
    }
    msgElement.scrollIntoView({ behavior: 'instant' })
  }

  export function onContainerResized(container: HTMLElement): void {
    if (!shouldScroll) return

    if (prevContainerWidth > 0 && container.clientWidth !== prevContainerWidth) {
      shouldScroll = false
      return
    }

    if (
      selectedMessageId &&
      container.clientHeight !== prevContainerHeight &&
      container.clientHeight > prevContainerHeight
    ) {
      // A little delay to avoid a lot of jumping/twitching
      tryScrollToMessage(300)
    }

    prevContainerHeight = container.clientHeight
    prevContainerWidth = container.clientWidth
  }

  let isNewestFirst = getActivityNewestFirst()
  $: activityRows = reconcileRows(filteredMessages, isNewestFirst, object._id)

  function reconcileRows(messages: DisplayActivityMessage[], newestFirst: boolean, owner: Ref<Doc>): ActivityRow[] {
    if (runOwner !== owner) {
      runOwner = owner
      runOverrides = new Map()
      return buildActivityRows(messages, newestFirst)
    }
    return buildActivityRows(messages, newestFirst, activityRows)
  }
  $: previousMessages = new Map(filteredMessages.map((message, index) => [message._id, filteredMessages[index - 1]]))
  $: runs = activityRows.filter((row) => row.kind === 'run')
  $: allExpanded = runs.length > 0 && runs.every((row) => runExpanded(row.key, runOverrides, expandedByDefault))
  $: highlightedId = resolveHighlightedId(filteredMessages, selectedMessageId)

  function resolveHighlightedId(
    messages: DisplayActivityMessage[],
    selected: Ref<ActivityMessage> | undefined
  ): Ref<ActivityMessage> | undefined {
    return selected === undefined
      ? undefined
      : messages.find((message) => activityMessageIncludesId(message, selected))?._id
  }

  function runExpanded(key: string, overrides: ReadonlyMap<string, boolean>, defaultValue: boolean): boolean {
    return overrides.get(key) ?? defaultValue
  }

  function setRunExpanded(key: string, expanded: boolean): void {
    runOverrides = new Map(runOverrides).set(key, expanded)
  }

  function readExpandedPreference(): boolean {
    try {
      return localStorage.getItem(expandedPreferenceKey) === 'true'
    } catch {
      return false
    }
  }

  function toggleAllChanges(): void {
    expandedByDefault = !allExpanded
    runOverrides = new Map()
    try {
      localStorage.setItem(expandedPreferenceKey, String(expandedByDefault))
    } catch {
      // The current feed still follows the selected default when storage is disabled.
    }
  }

  $: extensions = getExtensions(object._class)

  function getExtensions(_class: Ref<Class<Doc>>): ActivityExtension[] {
    try {
      let clazz: Ref<Class<Doc>> | undefined = _class
      while (clazz !== undefined) {
        const res = client.getModel().findAllSync(activity.class.ActivityExtension, { ofClass: clazz })
        if (res.length > 0) {
          return res
        }
        clazz = hierarchy.getClass(clazz).extends
      }
    } catch (e: any) {
      Analytics.handleError(e)
      return []
    }
    return []
  }

  // Load references from other spaces separately because they can have any different spaces
  $: if ((object.references ?? 0) > 0) {
    refsQuery.query(
      activity.class.ActivityReference,
      { attachedTo: object._id, space: { $ne: getSpace(object) } },
      (res) => {
        refs = res
        isRefsLoading = false
      },
      {
        sort: {
          createdOn: SortingOrder.Ascending
        }
      }
    )
  } else {
    isRefsLoading = false
    refsQuery.unsubscribe()
  }

  $: allMessages = sortActivityMessages(messages.concat(refs))

  function updateActivityMessages(objectId: Ref<Doc>, order: SortingOrder): void {
    isMessagesLoading = true

    const res = activityMessagesQuery.query(
      activity.class.ActivityMessage,
      { attachedTo: objectId, space: getSpace(object) },
      (result: ActivityMessage[]) => {
        messages = combineActivityMessages(result, order, true)
        isMessagesLoading = false
      },
      {
        sort: {
          createdOn: SortingOrder.Ascending
        },
        lookup: {
          _id: {
            reactions: activity.class.Reaction
          }
        },
        showArchived: true
      }
    )
    if (!res) {
      isMessagesLoading = false
    }
  }

  $: isLoading = isMessagesLoading || isRefsLoading
  async function handleFilteredMessages(event: CustomEvent<DisplayActivityMessage[]>): Promise<void> {
    filteredMessages = event.detail
    await tick()
    if (activityBox === undefined || isLoading || filteredMessages.length === 0) return
    shouldScroll = true
    await scrollToMessage(selectedMessageId)
  }

  $: updateActivityMessages(object._id, isNewestFirst ? SortingOrder.Descending : SortingOrder.Ascending)

  export function editLastMessage(): void {
    if (isMessagesLoading) return

    const me = getCurrentAccount()
    const mySocialIds = new Set(me.socialIds)

    const start = isNewestFirst ? 0 : filteredMessages.length - 1
    const end = isNewestFirst ? filteredMessages.length : -1
    const step = isNewestFirst ? 1 : -1

    let lastMessage: ActivityMessage | undefined

    for (let i = start; i !== end; i += step) {
      const m = filteredMessages[i]
      if (m.collection === 'comments' && m.createdBy != null && mySocialIds.has(m.createdBy)) {
        lastMessage = m
        break
      }
    }

    if (lastMessage == null) return
    editingMessageStore.set(lastMessage._id)

    void scrollToMessage(lastMessage._id, true)
  }

  function handleKeyDown(e: KeyboardEvent): void {
    const key = e.key

    if ((key === 'ArrowUp' && !isNewestFirst) || (key === 'ArrowDown' && isNewestFirst)) {
      if ($editingMessageStore !== undefined) return
      editLastMessage()
    }
  }
</script>

<Section label={activity.string.Activity} icon={activity.icon.Activity}>
  <svelte:fragment slot="header">
    {#if isLoading}
      <div class="ml-1">
        <Spinner size="small" />
      </div>
    {/if}
    <ActivityFilter messages={allMessages} {object} on:update={handleFilteredMessages} bind:isNewestFirst />
    {#if runs.length > 0}
      <button
        type="button"
        class="activity-change-toggle"
        data-id="activity-toggle-all-changes"
        aria-expanded={allExpanded}
        on:click={toggleAllChanges}
      >
        <Label label={allExpanded ? activity.string.CollapseAllChanges : activity.string.ExpandAllChanges} />
      </button>
    {/if}
  </svelte:fragment>

  <svelte:fragment slot="content">
    {#if isNewestFirst && showCommenInput}
      <div class="ref-input newest-first">
        <ActivityExtensionComponent
          kind="input"
          {extensions}
          props={{ object, boundary, focusIndex, withTypingInfo: true, onKeyDown: handleKeyDown }}
        />
      </div>
    {/if}
    <div
      class="p-activity select-text"
      id={activity.string.Activity}
      class:newest-first={isNewestFirst}
      bind:this={activityBox}
    >
      {#if filteredMessages.length}
        <Grid column={1} rowGap={0}>
          {#each activityRows as row (row.key)}
            {#if row.kind === 'run'}
              {@const expanded = runExpanded(row.key, runOverrides, expandedByDefault)}
              <ActivityChangeRun count={row.count} {expanded} on:toggle={() => setRunExpanded(row.key, !expanded)}>
                <svelte:fragment slot="summary">
                  {#key row.latest._id}
                    <ActivityFeedMessage
                      message={row.latest}
                      {object}
                      grouped={false}
                      eager={selectedMessageId !== undefined}
                      highlighted={highlightedId === row.latest._id}
                    />
                  {/key}
                </svelte:fragment>
                {#each row.messages as message, index (message._id)}
                  <ActivityFeedMessage
                    {message}
                    {object}
                    grouped={canGroupMessages(message, row.messages[index - 1])}
                    eager={selectedMessageId !== undefined}
                    highlighted={highlightedId === message._id}
                  />
                {/each}
              </ActivityChangeRun>
            {:else}
              <ActivityFeedMessage
                message={row.message}
                {object}
                grouped={canGroupMessages(row.message, previousMessages.get(row.message._id))}
                eager={selectedMessageId !== undefined}
                highlighted={highlightedId === row.message._id}
              />
            {/if}
          {/each}
        </Grid>
      {/if}
    </div>
    {#if showCommenInput && !isNewestFirst}
      <div class="ref-input oldest-first">
        <ActivityExtensionComponent
          kind="input"
          {extensions}
          props={{ object, boundary, focusIndex, withTypingInfo: true, onKeyDown: handleKeyDown }}
        />
      </div>
    {/if}
  </svelte:fragment>
</Section>

<style lang="scss">
  .activity-change-toggle {
    border: 0;
    border-radius: var(--small-BorderRadius);
    padding: 0.25rem 0.5rem;
    color: var(--global-primary-LinkColor);
    background: transparent;
    font: inherit;
    cursor: pointer;

    &:focus-visible {
      outline: 2px solid currentColor;
      outline-offset: 0.125rem;
    }
  }

  .ref-input {
    flex-shrink: 0;
    &.newest-first {
      margin-bottom: 1rem;
      padding-top: 1rem;
    }
    &.oldest-first {
      padding-bottom: 2.5rem;
    }
  }

  .p-activity {
    &.newest-first {
      padding-bottom: 1.75rem;
    }
    &:not(.newest-first) {
      margin: 1.75rem 0;
    }
  }

  .invisible {
    display: none;
  }

  :global(.grid .msgactivity-container.showIcon:last-child::after) {
    content: none;
  }
</style>
