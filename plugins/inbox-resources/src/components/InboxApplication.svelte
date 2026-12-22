<!--
// Copyright © 2025 Hardcore Engineering Inc.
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
  import {
    defineSeparators,
    Separator,
    deviceOptionsStore as deviceInfo,
    resolvedLocationStore,
    Location,
    restoreLocation,
    Component,
    closePanel,
    getCurrentLocation
  } from '@hcengineering/ui'
  import { onDestroy } from 'svelte'
  import { getClient } from '@hcengineering/presentation'
  import { inboxId } from '@hcengineering/inbox'
  import view from '@hcengineering/view'
  import { Class, Doc, getCurrentAccount, Ref } from '@hcengineering/core'
  import notification, { DocNotifyContext, InboxNotification } from '@hcengineering/notification'
  import type { MessageTarget } from '@hcengineering/communication-resources'
  import { MessageID, Notification } from '@hcengineering/communication-types'
  import chunter from '@hcengineering/chunter'
  import activity, { ActivityMessage } from '@hcengineering/activity'
  import { InboxNotificationsClientImpl } from '@hcengineering/notification-resources'
  import { getResource } from '@hcengineering/platform'
  import { get } from 'svelte/store'
  import cardPlugin from '@hcengineering/card'

  import InboxNavigation from './InboxNavigation.svelte'
  import { closeDoc, getDocInfoFromLocation, getMessageInfoFromLocation, navigateToDoc } from '../location'
  import InboxHeader from './InboxHeader.svelte'
  import { NavigationItem } from '../type'
  import { shouldLookupLegacyContext } from './inbox-navigation'

  const client = getClient()
  const hierarchy = client.getHierarchy()

  const inboxClient = InboxNotificationsClientImpl.getClient()
  const notificationsByContextStore = inboxClient.inboxNotificationsByContext
  const contextByIdStore = inboxClient.contextById
  const contextByDocStore = inboxClient.contextByDoc

  let replacedPanelElement: HTMLElement
  let doc: Doc | undefined = undefined
  let legacyContext: DocNotifyContext | undefined = undefined
  let legacyMessage: ActivityMessage | undefined = undefined
  let messageTarget: MessageTarget | undefined = undefined
  let locationRevision = 0
  let needRestoreLoc = true

  let urlObjectId: Ref<Doc> | undefined = undefined
  let urlObjectClass: Ref<Class<Doc>> | undefined = undefined

  function updateMessageTarget(info: ReturnType<typeof getMessageInfoFromLocation>): void {
    if (info?.date === undefined) {
      messageTarget = undefined
    } else if (messageTarget?.id !== info.id || messageTarget.date.getTime() !== info.date.getTime()) {
      messageTarget = { id: info.id as MessageID, date: info.date, request: locationRevision }
    }
  }

  async function syncLocation(loc: Location): Promise<void> {
    const revision = ++locationRevision
    if (loc.path[2] !== inboxId) {
      return
    }

    const docInfo = getDocInfoFromLocation(loc)

    if (docInfo == null) {
      doc = undefined
      urlObjectId = undefined
      urlObjectClass = undefined
      legacyContext = undefined
      messageTarget = undefined
      if (needRestoreLoc) {
        needRestoreLoc = false
        restoreLocation(loc, inboxId)
      }
      return
    }

    urlObjectId = docInfo._id
    urlObjectClass = docInfo._class

    needRestoreLoc = false

    const thread = loc?.path[4] as Ref<ActivityMessage>

    if (docInfo._id !== doc?._id) {
      const found = await client.findOne(docInfo._class, { _id: docInfo._id })
      // Another link was opened in the meantime.
      if (revision !== locationRevision) return
      doc = found
    }

    const messageInfo = getMessageInfoFromLocation(loc)
    updateMessageTarget(messageInfo)

    if (doc != null) {
      const queryContext = loc.query?.context as Ref<DocNotifyContext>
      const ctx =
        $contextByIdStore.get(queryContext) ?? $contextByDocStore.get(thread) ?? $contextByDocStore.get(urlObjectId)

      if (ctx != null) {
        legacyContext = ctx
      } else if (shouldLookupLegacyContext(doc._id, queryContext, legacyContext)) {
        legacyContext = await client.findOne(notification.class.DocNotifyContext, {
          objectId: doc._id,
          user: getCurrentAccount().uuid
        })
      }
    }

    const messageId = messageInfo?.id

    if (thread !== undefined) {
      const fn = await getResource(chunter.function.OpenThreadInSidebar)
      void fn(thread, undefined, undefined, messageInfo?.id as Ref<ActivityMessage>, { autofocus: false }, false)
    }

    if (messageId != null && messageInfo?.date == null) {
      legacyMessage = get(inboxClient.activityInboxNotifications).find(({ attachedTo }) => attachedTo === messageId)
        ?.$lookup?.attachedTo
      if (legacyMessage === undefined) {
        legacyMessage = await client.findOne(activity.class.ActivityMessage, { _id: messageId as Ref<ActivityMessage> })
      }
    }
  }

  let selectedNotificationId: string | undefined = undefined

  function select(
    event: CustomEvent<{
      navItem: NavigationItem
      doc: Doc
      notification?: InboxNotification | Notification
    }>
  ): void {
    const { navItem, notification, doc: ddoc } = event.detail
    if (ddoc == null) return

    const loc = getCurrentLocation()

    const notificationId = (notification as any)?._id ?? (notification as any)?.id
    if (
      navItem.type === 'modern' &&
      doc?._id === navItem._id &&
      getDocInfoFromLocation(loc)?._id === navItem._id &&
      getMessageInfoFromLocation(loc)?.id === (notification as Notification | undefined)?.messageId
    ) {
      // The location already points to the selection, so only repeat the request for its message.
      selectedNotificationId = notificationId
      if (messageTarget !== undefined) messageTarget = { ...messageTarget, request: ++locationRevision }
      return
    }
    if (
      navItem.type === 'legacy' &&
      doc?._id === navItem._id &&
      legacyContext?._id === navItem.context._id &&
      loc.path[2] === inboxId &&
      selectedNotificationId === notificationId
    ) {
      return
    }
    closePanel()
    selectedNotificationId = notificationId
    navigateToDoc(navItem, ddoc, notification)
  }

  function handleClose(): void {
    closePanel()
    doc = undefined
    legacyContext = undefined
    legacyMessage = undefined
    messageTarget = undefined
    closeDoc()
  }

  function isChunterChannel(_class: Ref<Class<Doc>>, urlObjectClass?: Ref<Class<Doc>>): boolean {
    const isActivityMessageContext = hierarchy.isDerived(_class, activity.class.ActivityMessage)
    const chunterClass = isActivityMessageContext ? (urlObjectClass ?? _class) : _class
    return hierarchy.isDerived(chunterClass, chunter.class.ChunterSpace)
  }

  $: void readLegacyDoc(doc, legacyContext, urlObjectClass)
  async function readLegacyDoc(
    doc: Doc | undefined,
    selectedContext?: DocNotifyContext,
    urlObjectClass?: Ref<Class<Doc>>
  ): Promise<void> {
    if (doc == null) return
    const isChunter = isChunterChannel(doc._class, urlObjectClass)

    const contextNotifications = $notificationsByContextStore.get(selectedContext?._id ?? ('' as any)) ?? []

    const ops = getClient().apply(undefined, 'readNotifications')
    try {
      await inboxClient.readNotifications(
        ops,
        contextNotifications
          .filter(({ _class, isViewed }) =>
            isChunter ? _class === notification.class.CommonInboxNotification : !isViewed
          )
          .map(({ _id }) => _id)
      )
    } finally {
      await ops.commit()
    }
  }

  onDestroy(
    resolvedLocationStore.subscribe((loc) => {
      void syncLocation(loc)
    })
  )

  defineSeparators('new-inbox', [
    { minSize: 15, maxSize: 60, size: 30, float: 'navigator' },
    { size: 'auto', minSize: 20, maxSize: 'auto' }
  ])

  $: $deviceInfo.replacedPanel = replacedPanelElement
  onDestroy(() => ($deviceInfo.replacedPanel = undefined))
</script>

<div class="hulyPanels-container inbox">
  {#if $deviceInfo.navigator.visible}
    <div
      class="antiPanel-navigator {$deviceInfo.navigator.direction === 'horizontal'
        ? 'portrait'
        : 'landscape'} border-left inbox__navigator"
      class:fly={$deviceInfo.navigator.float}
    >
      <div class="antiPanel-wrap__content hulyNavPanel-container">
        <InboxHeader />
        <div class="antiPanel-wrap__content hulyNavPanel-container">
          <InboxNavigation {doc} {legacyContext} on:select={select} on:clear={handleClose} />
        </div>
      </div>
      {#if !($deviceInfo.isMobile && $deviceInfo.isPortrait && $deviceInfo.minWidth)}
        <Separator name="new-inbox" float={$deviceInfo.navigator.float ? 'navigator' : true} index={0} />
      {/if}
    </div>
    <Separator
      name="new-inbox"
      float={$deviceInfo.navigator.float}
      index={0}
      color={'transparent'}
      separatorSize={0}
      short
    />
  {/if}

  <div bind:this={replacedPanelElement} class="hulyComponent inbox__panel">
    {#if doc}
      {@const panel = client.getHierarchy().classHierarchyMixin(doc._class, view.mixin.ObjectPanel)}
      <Component
        is={panel?.component ?? view.component.EditDoc}
        props={{
          _id: doc._id,
          _class: doc._class,
          context: legacyContext,
          autofocus: false,
          embedded: true,
          activityMessage: legacyMessage,
          messageTarget,
          props: { autofocus: false, context: legacyContext, activityMessage: legacyMessage }
        }}
        on:close={handleClose}
      />
    {/if}
  </div>
</div>

<style lang="scss">
  .inbox {
    &__navigator {
      position: relative;
    }

    &__panel {
      position: relative;
    }
  }
</style>
