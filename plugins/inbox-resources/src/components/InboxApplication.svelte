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
  import ui, {
    defineSeparators,
    Separator,
    deviceOptionsStore as deviceInfo,
    resolvedLocationStore,
    Location,
    resizeObserver,
    restoreLocation,
    Button,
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
  import { Notification } from '@hcengineering/communication-types'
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

  export let compact = false

  const INBOX_SPLIT_MIN_WIDTH = 720
  let inboxWidth = 0
  $: singlePane = compact || inboxWidth <= INBOX_SPLIT_MIN_WIDTH

  function resizeInbox(element: Element): void {
    inboxWidth = element.clientWidth
  }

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
  let needRestoreLoc = true
  let locationRevision = 0

  let urlObjectId: Ref<Doc> | undefined = undefined
  let urlObjectClass: Ref<Class<Doc>> | undefined = undefined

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
      if (revision !== locationRevision) return
      doc = found
    }

    if (doc != null) {
      const queryContext = loc.query?.context as Ref<DocNotifyContext>
      const ctx =
        $contextByIdStore.get(queryContext) ?? $contextByDocStore.get(thread) ?? $contextByDocStore.get(urlObjectId)

      if (ctx != null) {
        legacyContext = ctx
      } else if (shouldLookupLegacyContext(doc._id, queryContext, legacyContext)) {
        const context = await client.findOne(notification.class.DocNotifyContext, {
          objectId: doc._id,
          user: getCurrentAccount().uuid
        })
        if (revision !== locationRevision) return
        legacyContext = context
      }
    }

    const messageInfo = getMessageInfoFromLocation(loc)
    const messageId = messageInfo?.id

    if (thread !== undefined) {
      const fn = await getResource(chunter.function.OpenThreadInSidebar)
      if (revision !== locationRevision) return
      void fn(thread, undefined, undefined, messageInfo?.id as Ref<ActivityMessage>, { autofocus: false }, false)
    }

    if (messageId != null && messageInfo?.date == null) {
      legacyMessage = get(inboxClient.activityInboxNotifications).find(({ attachedTo }) => attachedTo === messageId)
        ?.$lookup?.attachedTo
      if (legacyMessage === undefined) {
        const message = await client.findOne(activity.class.ActivityMessage, { _id: messageId as Ref<ActivityMessage> })
        if (revision !== locationRevision) return
        legacyMessage = message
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
      loc.path[2] === inboxId &&
      selectedNotificationId === notificationId
    ) {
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
    locationRevision++
    needRestoreLoc = false
    closePanel()
    doc = undefined
    legacyContext = undefined
    legacyMessage = undefined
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

<div class="hulyPanels-container inbox" use:resizeObserver={resizeInbox}>
  <div
    class="inbox__navigator"
    class:antiPanel-navigator={!singlePane}
    class:border-left={!singlePane}
    class:hulyComponent={singlePane}
    class:compact-hidden={singlePane && doc !== undefined}
  >
    <div class="antiPanel-wrap__content hulyNavPanel-container">
      <InboxHeader />
      <div class="antiPanel-wrap__content hulyNavPanel-container">
        <InboxNavigation {doc} {legacyContext} on:select={select} on:clear={handleClose} />
      </div>
    </div>
  </div>
  {#if !singlePane}
    <Separator name="new-inbox" index={0} color={'transparent'} separatorSize={0} short />
  {/if}
  <div
    bind:this={replacedPanelElement}
    class="hulyComponent inbox__panel"
    class:compact-hidden={singlePane && doc === undefined}
  >
    {#if singlePane && doc !== undefined}
      <div class="compact-inbox-back">
        <Button label={ui.string.Back} height="44px" on:click={handleClose} />
      </div>
    {/if}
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
          props: { autofocus: false, context: legacyContext, activityMessage: legacyMessage }
        }}
        on:close={handleClose}
      />
    {/if}
  </div>
</div>

<style lang="scss">
  .inbox__navigator.antiPanel-navigator {
    // The separator assigns the list an inline width and minimum width.
    min-width: 0 !important;
    max-width: calc(100% - 20rem) !important;
  }

  .inbox__navigator {
    position: relative;
  }

  .compact-hidden {
    display: none;
  }

  .compact-inbox-back {
    flex-shrink: 0;
  }

  .inbox {
    &__panel {
      position: relative;
    }
  }
</style>
