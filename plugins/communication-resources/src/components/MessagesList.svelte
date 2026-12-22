<!-- Copyright © 2025 Hardcore Engineering Inc. -->
<!-- -->
<!-- Licensed under the Eclipse Public License, Version 2.0 (the "License"); -->
<!-- you may not use this file except in compliance with the License. You may -->
<!-- obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0 -->
<!-- -->
<!-- Unless required by applicable law or agreed to in writing, software -->
<!-- distributed under the License is distributed on an "AS IS" BASIS, -->
<!-- WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. -->
<!-- -->
<!-- See the License for the specific language governing permissions and -->
<!-- limitations under the License. -->

<script lang="ts">
  import { Card } from '@hcengineering/card'
  import {
    type Message,
    type NotificationContext,
    MessageType,
    NotificationType,
    Notification,
    Window
  } from '@hcengineering/communication-types'
  import {
    createMessagesQuery,
    createNotificationsQuery,
    getCommunicationClient,
    type MessageQueryParams
  } from '@hcengineering/presentation'
  import { SortingOrder, getCurrentAccount } from '@hcengineering/core'
  import { createEventDispatcher, onDestroy, onMount, tick } from 'svelte'
  import { deviceOptionsStore as deviceInfo, isAppFocusedStore } from '@hcengineering/ui'
  import { translationStore } from '@hcengineering/contact-resources'

  import { createMessagesObserver, getGroupDay, groupMessagesByDay, MessagesGroup } from '../messages'
  import MessagesGroupPresenter from './message/MessagesGroupPresenter.svelte'
  import MessagesLoading from './message/MessagesLoading.svelte'
  import { messageEditingStore } from '../stores'
  import type { MessageTarget } from '../types'

  export let card: Card
  export let context: NotificationContext | undefined = undefined
  export let readonly = false
  export let scrollDiv: HTMLDivElement
  export let contentDiv: HTMLDivElement
  export let position: 'start' | 'end'
  // Set by the owner until the message was shown or is no longer wanted.
  export let target: MessageTarget | undefined = undefined

  const dispatch = createEventDispatcher()
  const me = getCurrentAccount()
  const communicationClient = getCommunicationClient()
  const query = createMessagesQuery()
  const notificationsQuery = createNotificationsQuery()

  const scrollToNewThreshold = 50

  let initialLastView = context?.lastView
  let initialLastUpdate = context?.lastUpdate

  let shouldScrollToEnd = false

  let separatorDiv: HTMLDivElement | null | undefined = undefined

  let messages: Message[] = []
  let reactionNotifications: Notification[] = []
  let notifications: Notification[] = []
  let groups: MessagesGroup[] = []
  let window: Window<Message> | undefined = undefined
  let isLoading = true
  let messagesCount = 0

  let isScrollInitialized = false
  let isPageLoading = false
  let shouldScrollToNew = false
  let atBottom = false
  // New messages keep the end in view. Off after opening a linked message until the user scrolls to the end.
  let isFollowingEnd = true
  let restore: { scrollHeight: number } | undefined = undefined

  let prevPosition: 'start' | 'end' = position
  let prevRequest = target?.request
  let isTopLoaded: boolean | null = null
  let isTailLoaded = false

  let bottomOffset: number = 0
  let topOffset: number = 0

  const limit = $deviceInfo.isMobile ? 20 : 50
  let queryDef = getBaseQuery()
  let failedQuery: MessageQueryParams | undefined = undefined

  export function scrollToEnd(): void {
    shouldScrollToEnd = true
    position = 'end'
    reinit(position, true)
  }

  export function scrollDown(): void {
    scrollToEnd()
    readAllReactions()
  }

  export function canScrollDown(): boolean {
    return window !== undefined && window.hasNextPage()
  }

  $: if (
    (context?.lastView?.getTime() ?? 0) >= (context?.lastUpdate?.getTime() ?? 0) &&
    (notifications?.length ?? 0) > 0 &&
    atBottom &&
    $isAppFocusedStore
  ) {
    readNotifications(new Date())
  }

  $: translation = $translationStore

  $: reinit(position)
  $: openTarget(target)

  $: query.query(
    queryDef,
    (res: Window<Message>) => {
      if (res.hasError()) {
        if (target !== undefined) reportTarget(target, false)
        return
      }

      if (shouldRestoreScrollTop) {
        restore = {
          scrollHeight: scrollDiv.scrollHeight
        }
        shouldRestoreScrollTop = false
      }
      window = res
      messages = queryDef.order === SortingOrder.Ascending ? res.getResult() : res.getResult().reverse()

      if (messages.length < limit && res.hasNextPage()) {
        fillPage(res.loadNextPage())
      } else if (messages.length < limit && res.hasPrevPage()) {
        fillPage(res.loadPrevPage())
      }

      // Load a page before the linked message as well, so that there is something to scroll up to.
      const isContextMissing =
        target !== undefined && messages.length >= limit && messages[0].created >= target.date && res.hasPrevPage()
      if (isContextMissing) {
        fillPage(res.loadPrevPage())
      }

      if (isTopLoaded !== true && !window.hasPrevPage()) {
        isTopLoaded = true
        dispatch('top-loaded')
      } else if (isTopLoaded !== false && window.hasPrevPage()) {
        isTopLoaded = false
        dispatch('top-hidden')
      }

      isTailLoaded = !window.hasNextPage()

      groups = groupMessagesByDay(messages)
      isLoading = isContextMissing || (messages.length < limit && (res.hasNextPage() || res.hasPrevPage()))

      void onMessagesReceive(messages)
    },
    {
      autoExpand: true,
      threads: true,
      attachments: true,
      reactions: true,
      language: translation?.enabled === true ? translation?.translateTo : undefined
    }
  )

  $: if (context !== undefined) {
    void notificationsQuery.query(
      {
        contextId: context.id,
        read: false
      },
      (res) => {
        const result = res.getResult()
        reactionNotifications = result.filter((notification) => notification.type === NotificationType.Reaction)
        notifications = result.filter((notification) => notification.type !== NotificationType.Reaction)
        if (reactionNotifications.length > 0) {
          readViewport($isAppFocusedStore)
        }
      }
    )
  } else {
    notificationsQuery.unsubscribe()
  }

  let ro: ResizeObserver | undefined = undefined
  let prev: number = -1

  function lastGroupObserver(node: HTMLDivElement): { destroy: () => void } {
    ro =
      ro ??
      new ResizeObserver(() => {
        if (!isScrollInitialized) return
        const diff = node.clientHeight - prev
        prev = node.clientHeight
        if (!isFollowingEnd) {
          updateOffsets()
          return
        }
        if (diff < 0 || window?.hasNextPage()) return

        if (atBottom || bottomOffset - diff < 30) {
          dispatch('action', { id: 'hideScrollBar' })
          if (!$isAppFocusedStore) {
            scrollToStartOfNew()
          } else {
            scrollToBottom(true)
          }
        }
      })
    ro.observe(node)

    return {
      destroy() {
        ro?.unobserve(node)
      }
    }
  }

  function reinit(position: 'start' | 'end', force = false): void {
    if (prevPosition === position && !force) return
    prevPosition = position

    if (position === 'start' && isTopLoaded) return

    if (position === 'end' && isTailLoaded) {
      isFollowingEnd = true
      scrollToBottom(true)
      updateOffsets()
    } else {
      reload()
    }
  }

  function reload(): void {
    window = undefined
    isPageLoading = false
    isTailLoaded = false
    isTopLoaded = null
    restore = undefined
    shouldRestoreScrollTop = false
    shouldScrollToNew = false
    atBottom = false
    isFollowingEnd = true
    messages = []
    groups = []
    isLoading = true
    isScrollInitialized = false
    // An equal query is ignored while it is active, but the emptied list needs its result again.
    query.unsubscribe()
    queryDef = getBaseQuery()
  }

  // Without the additional page the loaded messages are still usable.
  function fillPage(page: Promise<void>): void {
    const requestedQuery = queryDef
    page.catch((err) => {
      console.error(err)
      failedQuery = requestedQuery
    })
  }

  function reportTarget(target: MessageTarget, shown: boolean): void {
    dispatch('action', { id: 'messageTarget', request: target.request, shown })
  }

  function openTarget(target: MessageTarget | undefined): void {
    if (target?.request === prevRequest) return
    prevRequest = target?.request

    if (target === undefined) {
      // Keep the messages around a shown target, otherwise replace the page that was loaded for it.
      if (!isScrollInitialized) reload()
    } else if (!isScrollInitialized || !showTarget(target)) {
      reload()
    }
  }

  function findMessageElement(id: MessageTarget['id']): HTMLElement | undefined {
    // Merged activity messages are rendered as the first one of them.
    for (let i = messages.findIndex((it) => it.id === id); i >= 0; i--) {
      const element = contentDiv.querySelector<HTMLElement>(`[id="${messages[i].id}"]`)
      if (element != null) return element
    }
  }

  function showTarget(target: MessageTarget): boolean {
    const element = findMessageElement(target.id)
    if (element === undefined) return false

    isFollowingEnd = false
    scrollToWithOffset(scrollDiv, element, 80)
    updateOffsets()
    element.animate([{}, { backgroundColor: 'var(--global-ui-hover-highlight-BackgroundColor)' }, {}], {
      duration: 3000,
      easing: 'ease-in-out'
    })
    reportTarget(target, true)
    return true
  }

  function getBaseQuery(): MessageQueryParams {
    if (target !== undefined) {
      return {
        cardId: card._id,
        order: SortingOrder.Ascending,
        limit,
        from: target.date
      }
    }
    if (position === 'start') {
      return {
        cardId: card._id,
        order: SortingOrder.Ascending,
        limit
      }
    }
    initialLastView = context?.lastView
    initialLastUpdate = context?.lastUpdate
    const unread = initialLastView != null && initialLastUpdate != null && initialLastUpdate > initialLastView
    const order = unread && !shouldScrollToEnd ? SortingOrder.Ascending : SortingOrder.Descending

    return {
      cardId: card._id,
      order,
      limit,
      from: unread && !shouldScrollToEnd && initialLastView != null ? initialLastView : undefined
    }
  }

  function getBottomOffset(): number {
    return Math.max(0, Math.floor(scrollDiv.scrollHeight - scrollDiv.scrollTop - scrollDiv.clientHeight))
  }

  function getTopOffset(): number {
    return Math.floor(scrollDiv.scrollTop - contentDiv.offsetTop)
  }

  function updateOffsets(): void {
    bottomOffset = getBottomOffset()
    topOffset = getTopOffset()
    updateShouldScrollToNew()
  }

  function updateShouldScrollToNew(): void {
    if (window === undefined || window.hasNextPage()) {
      shouldScrollToNew = false
      atBottom = false
      return
    }

    shouldScrollToNew = isFollowingEnd && bottomOffset <= scrollToNewThreshold
    atBottom = bottomOffset < 10
  }

  function shouldLoadPrevPage(): boolean {
    return topOffset <= 10
  }

  function shouldLoadNextPage(): boolean {
    return bottomOffset <= 200
  }

  function loadMore(direction: 'up' | 'down'): void {
    if (window === undefined || !isScrollInitialized) return

    if (shouldLoadPrevPage() && window.hasPrevPage() && direction === 'up') {
      void loadPrevPage()
    } else if (shouldLoadNextPage() && window.hasNextPage() && direction === 'down') {
      void loadNextPage()
    }
  }

  let shouldRestoreScrollTop = false

  async function loadPrevPage(): Promise<void> {
    if (window === undefined || isPageLoading || scrollDiv == null) return

    try {
      isPageLoading = true
      shouldScrollToNew = false
      atBottom = false
      shouldRestoreScrollTop = true
      await window.loadPrevPage()
    } catch (err) {
      console.error(err)
    } finally {
      shouldRestoreScrollTop = false
      isPageLoading = false
    }
  }

  async function loadNextPage(): Promise<void> {
    if (window === undefined || isPageLoading) return
    if ((restore?.scrollHeight ?? 0) !== 0) return

    try {
      isPageLoading = true
      shouldScrollToNew = false
      atBottom = false
      await window.loadNextPage()
    } catch (err) {
      console.error(err)
    } finally {
      isPageLoading = false
    }
  }

  function scrollToBottom(forced = false): void {
    if (!$isAppFocusedStore && !forced) return
    scrollDiv.scroll({ top: scrollDiv.scrollHeight, behavior: 'instant' })
  }

  function restoreScroll(): void {
    if (restore == null) return
    dispatch('action', { id: 'hideScrollBar' })
    const newScrollHeight = scrollDiv.scrollHeight
    scrollDiv.scrollTop = newScrollHeight - restore.scrollHeight + scrollDiv.scrollTop
    restore = undefined
  }

  let rafId: any | null = null
  let lastScrollTop: number = 0

  function handleScroll(): void {
    if (rafId !== null) return
    rafId = requestAnimationFrame(() => {
      const top = scrollDiv.scrollTop
      const direction = top > lastScrollTop ? 'down' : 'up'

      const wasAtBottom = bottomOffset < 10

      lastScrollTop = top
      updateOffsets()
      if (!wasAtBottom && atBottom && !isFollowingEnd) {
        isFollowingEnd = true
        updateShouldScrollToNew()
      }
      loadMore(direction)
      void readAll()
      rafId = null
    })
  }

  $: updateSeparator($isAppFocusedStore, context)
  $: readViewport($isAppFocusedStore)

  function updateSeparator(isAppFocused: boolean, context: NotificationContext | undefined): void {
    if (isAppFocused || context == null || window == null) return
    const separatorIndex = messages.findIndex(
      ({ created, creator }) => !me.socialIds.includes(creator) && created.getTime() > context.lastView.getTime()
    )
    if (separatorIndex === -1) return
    separatorDate = messages[separatorIndex].created
  }

  function readAllReactions(): void {
    if (reactionNotifications.length === 0) return
    for (const notification of reactionNotifications) {
      void communicationClient.updateNotifications(
        notification.contextId,
        {
          id: notification.id
        },
        true
      )
    }
  }
  function readViewport(isAppFocused: boolean): void {
    if (!isAppFocused || context == null || window == null) return

    const containerRect = scrollDiv.getBoundingClientRect()
    const items = Array.from(contentDiv.getElementsByClassName('message')).reverse()

    const visible: Element[] = []

    for (const item of items) {
      const rect = item.getBoundingClientRect()

      const isVisible = rect.top < containerRect.bottom && rect.bottom > containerRect.top

      if (isVisible) {
        visible.push(item)
      }

      if (!isVisible && visible.length > 0) {
        break
      }
    }
    if (visible.length === 0) return

    const message = messages.find((it) => it.id === visible[0].id)
    if (message == null) return

    readNotifications(message.created)

    for (const item of visible) {
      const reaction = reactionNotifications.find((it) => it.messageId === item.id)
      if (reaction != null) {
        void communicationClient.updateNotifications(
          reaction.contextId,
          {
            id: reaction.id
          },
          true
        )
      }
    }
  }

  function scrollToStartOfNew(): void {
    if (!shouldScrollToNew) return
    updateSeparator($isAppFocusedStore, context)
    if (separatorDate == null) {
      scrollToBottom(true)
      return
    }

    const firstNewMessageIndex = messages.findIndex(
      ({ created, creator }) =>
        separatorDate && !me.socialIds.includes(creator) && created.getTime() === separatorDate.getTime()
    )

    if (firstNewMessageIndex === -1) return
    const msg = messages[firstNewMessageIndex]
    if (msg == null) return

    const messagesElement = contentDiv.querySelector(`[id="${msg.id}"]`)
    if (messagesElement == null) return
    const topOffset = messagesElement.getBoundingClientRect().top - 100
    const bottomOffset = getBottomOffset()
    if (topOffset < 0) return

    if (bottomOffset < topOffset) {
      scrollToBottom(true)
    } else {
      scrollDiv.scrollBy({ top: topOffset, behavior: 'instant' })
    }
  }

  async function readAll(): Promise<void> {
    if (window == null || context == null || !isScrollInitialized || window.hasNextPage() || !$isAppFocusedStore) return

    if ((newLastView ?? context.lastView).getTime() >= context.lastUpdate.getTime()) {
      return
    }
    if (bottomOffset < 10) {
      readNotifications(new Date())
    }
  }

  async function onMessagesReceive(res: Message[]): Promise<void> {
    if (messagesCount === res.length) return
    const prevCount = messagesCount
    messagesCount = res.length

    if (prevCount > messagesCount) return
    await tick()

    restoreScroll()

    if (!$isAppFocusedStore) {
      scrollToStartOfNew()
    } else if (shouldScrollToNew && prevCount > 0 && isScrollInitialized) {
      dispatch('action', { id: 'hideScrollBar' })
      scrollToBottom()
    }
  }

  let newLastView: Date | undefined = context?.lastView
  let separatorDate: Date | undefined = undefined
  let readNotificationsTimer: any | undefined = undefined
  let unsubscribeObserver: (() => void) | undefined = undefined

  function readNotifications(date: Date): void {
    if (readNotificationsTimer != null) {
      clearTimeout(readNotificationsTimer)
      readNotificationsTimer = undefined
    }
    readNotificationsTimer = setTimeout(() => {
      if (context == null || context.lastView >= date) return
      void communicationClient.updateNotificationContext(context.id, date)
    }, 500)
  }

  $: initMessageObserver(contentDiv, isScrollInitialized, context)

  function initMessageObserver(
    contentDiv: HTMLDivElement,
    isScrollInitialized: boolean,
    context: NotificationContext | undefined
  ): void {
    if (!isScrollInitialized || context == null) return
    if (unsubscribeObserver != null) return

    unsubscribeObserver = createMessagesObserver(contentDiv, (messageDiv) => {
      if (!$isAppFocusedStore) return
      const id = messageDiv.id
      const message = messages.find((it) => it.id === id)
      if (message === undefined) return
      const shouldRead = newLastView == null || message.created > newLastView
      const reactionsToRead = reactionNotifications.filter((it) => it.messageId === message.id)

      if (shouldRead) {
        newLastView = message.created
        readNotifications(message.created)
      }

      if (reactionsToRead.length > 0) {
        for (const reaction of reactionsToRead) {
          void communicationClient.updateNotifications(
            reaction.contextId,
            {
              id: reaction.id
            },
            true
          )
        }
      }
    })
  }

  $: void initializeScroll(isLoading && failedQuery !== queryDef, separatorDiv)

  function scrollToWithOffset(container: HTMLElement, target: HTMLElement, offset: number): void {
    const containerTop = container.getBoundingClientRect().top
    const targetTop = target.getBoundingClientRect().top
    const currentScroll = container.scrollTop

    const scrollTo = currentScroll + (targetTop - containerTop) - offset

    container.scrollTo({ top: scrollTo, behavior: 'instant' })
  }

  $: if (isScrollInitialized) {
    dispatch('loaded')
  }
  async function initializeScroll(isLoading: boolean, separatorDiv?: HTMLDivElement | null): Promise<void> {
    if (isLoading || isScrollInitialized) return
    const initializedQuery = queryDef

    if (target !== undefined) {
      await tick() // Wait for the DOM to update
      if (initializedQuery !== queryDef || isScrollInitialized || target === undefined) return
      if (showTarget(target)) {
        isScrollInitialized = true
      } else {
        // The message was removed or is not accessible.
        reportTarget(target, false)
      }
      return
    }

    if (position === 'start') {
      isScrollInitialized = true
      shouldScrollToNew = false
      updateShouldScrollToNew()
      bottomOffset = getBottomOffset()
      topOffset = getTopOffset()
      dispatch('loaded')
      return
    }

    const separatorIndex =
      initialLastView !== undefined
        ? messages.findIndex(
            ({ created, creator }) =>
              initialLastView != null && !me.socialIds.includes(creator) && created > initialLastView
          )
        : -1

    if (separatorIndex === -1 || shouldScrollToEnd) {
      await tick() // Wait for the DOM to update
      if (initializedQuery !== queryDef) return
      shouldScrollToEnd = false
      scrollToBottom(true)
      shouldScrollToNew = true
      atBottom = true
      bottomOffset = getBottomOffset()
      topOffset = getTopOffset()
      separatorDate = undefined
      isScrollInitialized = true
      dispatch('loaded')
      return
    }

    separatorDate = messages[separatorIndex].created
    if (separatorDiv != null) {
      await tick() // Wait for the DOM to update
      if (initializedQuery !== queryDef) return
      scrollToWithOffset(scrollDiv, separatorDiv, 80)
      updateShouldScrollToNew()
      bottomOffset = getBottomOffset()
      topOffset = getTopOffset()
      setTimeout(() => {
        if (initializedQuery !== queryDef) return
        isScrollInitialized = true
      }, 10)
      dispatch('loaded')
    }
  }

  onDestroy(() => {
    if (unsubscribeObserver != null) {
      unsubscribeObserver()
    }

    scrollDiv.removeEventListener('scroll', handleScroll)
  })

  onMount(() => {
    scrollDiv.addEventListener('scroll', handleScroll, { passive: true })
  })

  export function editLastMessage(): void {
    if (window == null || window.hasNextPage()) return
    if (!atBottom) return

    const me = getCurrentAccount()

    let lastMessage: Message | undefined = undefined
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i]
      if (message.type === MessageType.Activity) continue
      if (!me.socialIds.includes(message.creator)) continue
      lastMessage = message
      break
    }
    if (lastMessage == null) return

    messageEditingStore.set(lastMessage.id)
    const messagesElement = contentDiv.querySelector(`[id="${lastMessage.id}"]`)
    if (messagesElement == null) return

    const containerRect = scrollDiv.getBoundingClientRect()
    const rect = messagesElement.getBoundingClientRect()

    const isVisible = rect.top < containerRect.bottom && rect.bottom > containerRect.top

    if (!isVisible) {
      messagesElement.scrollIntoView({ behavior: 'instant', block: 'end' })
    }
  }
</script>

{#if window !== undefined && window.hasPrevPage()}
  <MessagesLoading />
{/if}
{#each groups as group, index (group.day.toString())}
  {@const withSeparator = separatorDate != null && getGroupDay(separatorDate) === group.day}
  {@const isLastGroup = index === groups.length - 1}
  {#if withSeparator}
    <MessagesGroupPresenter
      bind:separatorDiv
      {card}
      date={group.day}
      messages={group.messages}
      {readonly}
      {separatorDate}
      customObserver={isLastGroup ? lastGroupObserver : undefined}
    />
  {:else}
    <MessagesGroupPresenter
      {card}
      date={group.day}
      messages={group.messages}
      {readonly}
      customObserver={isLastGroup ? lastGroupObserver : undefined}
    />
  {/if}
{/each}
{#if window !== undefined && window.hasNextPage()}
  <MessagesLoading />
{/if}
