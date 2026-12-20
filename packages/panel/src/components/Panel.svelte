<!--
    // Copyright © 2020, 2021 Anticrm Platform Contributors.
    // Copyright © 2021, 2023 Hardcore Engineering Inc.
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
  import { afterUpdate, createEventDispatcher, onDestroy, SvelteComponent } from 'svelte'
  import { Writable, writable } from 'svelte/store'

  import activity from '@hcengineering/activity'
  import { AccountRole, Doc, getCurrentAccount } from '@hcengineering/core'
  import {
    Component,
    deviceOptionsStore as deviceInfo,
    getCurrentLocation,
    printModeStore,
    Panel,
    Scroller,
    resizeObserver,
    HeaderAdaptive
  } from '@hcengineering/ui'
  import type { ButtonItem } from '@hcengineering/ui'
  import { getResource } from '@hcengineering/platform'
  import presence from '@hcengineering/presence'

  export let title: string | undefined = undefined
  export let withoutActivity: boolean = false
  export let withoutInput: boolean = false
  export let withoutTitle: boolean = false
  export let object: Doc
  export let panelWidth: number = 0
  export let innerWidth: number = 0
  export let isHeader: boolean = true
  export let isSub: boolean = true
  export let isAside: boolean = true
  export let isUtils: boolean = true
  export let isPresence: boolean = true
  export let isCustomAttr: boolean = true
  export let floatAside: boolean = false
  export let allowClose: boolean = true
  export let embedded: boolean = false
  export let useMaxWidth: boolean | undefined = undefined
  export let sideContentSpace: number = 0
  export let isFullSize: boolean = false
  export let contentClasses: string | undefined = undefined
  export let content: HTMLElement | undefined | null = undefined
  export let withoutContentScroll: boolean = false
  export let customAside: ButtonItem[] | undefined = undefined
  export let selectedAside: string | boolean = customAside ? customAside[0].id : isAside
  export let printHeader: boolean = true
  export let printAside: boolean = false
  export let printActivity: boolean = true
  export let adaptive: HeaderAdaptive = 'disabled'
  export let hideBefore: boolean = false
  export let hideSearch: boolean = true
  export let hideActions: boolean = false
  export let hideExtra: boolean = false
  export let overflowExtra: boolean = false

  const account = getCurrentAccount()
  $: isGuest = account.role === AccountRole.DocGuest

  $: showActivity = !withoutActivity && !isGuest

  export function getAside(): string | boolean {
    return panel.getAside()
  }
  export function setAside(id: string | boolean): void {
    panel.setAside(id)
  }

  const dispatch = createEventDispatcher()

  let lastHref: string
  let lastObject: Doc['_id'] | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let updateGeneration = 0
  let mobileScrollElement: HTMLElement | undefined | null
  let lastMobileScroll: { element: HTMLElement; objectId: Doc['_id'] } | undefined
  let panel: Panel

  let activityRef: SvelteComponent | undefined

  const PanelScrollTop: Writable<Record<string, number>> = writable<Record<string, number>>({})

  // The activity highlight adds and removes the `message` query of the page a linked message belongs to.
  const pageOf = (href: string): string => {
    const url = new URL(href)
    url.searchParams.delete('message')
    return url.href
  }

  afterUpdate(async () => {
    clearTimeout(timer)
    const generation = ++updateGeneration
    const objectId = object._id
    if ($deviceInfo.isMobile) {
      if (
        mobileScrollElement != null &&
        (lastMobileScroll?.element !== mobileScrollElement || lastMobileScroll.objectId !== objectId)
      ) {
        lastMobileScroll = { element: mobileScrollElement, objectId }
        if (!showActivity || getCurrentLocation().query?.message == null) {
          mobileScrollElement.scrollTop = 0
        }
      }
      return
    }

    lastMobileScroll = undefined
    const href = window.location.href
    const scrollElement = content
    const isCurrent = (): boolean =>
      generation === updateGeneration &&
      href === window.location.href &&
      objectId === object._id &&
      !$deviceInfo.isMobile &&
      scrollElement === content

    const fn = await getResource(activity.function.ShouldScrollToActivity)
    if (!isCurrent()) return

    const page = pageOf(href)
    if (showActivity && fn?.()) {
      // The activity positions the target. Its URL cleanup must keep that position.
      lastHref = page
      lastObject = objectId
      return
    }

    if (scrollElement == null || (lastHref === page && lastObject === objectId)) return

    let lastHeight = -1
    let count = 0
    const checkHeight = (): void => {
      if (!isCurrent() || (showActivity && fn?.())) return

      const height = scrollElement.scrollHeight
      if (lastHeight <= height && count <= 10) {
        count = lastHeight < height ? 0 : count + 1
        lastHeight = height
        timer = setTimeout(checkHeight, 50)
      } else {
        scrollElement.scrollTop = $PanelScrollTop[page] ?? 0
        $PanelScrollTop[page] = 0
        lastHref = page
        lastObject = objectId
      }
    }
    timer = setTimeout(checkHeight, 50)
  })

  onDestroy(() => {
    updateGeneration++
    clearTimeout(timer)
  })

  $: max = useMaxWidth === true || $printModeStore
</script>

<Panel
  bind:this={panel}
  bind:isAside
  {isHeader}
  bind:panelWidth
  bind:innerWidth
  bind:mobileScrollElement
  bind:withoutTitle
  on:open
  on:close
  {allowClose}
  {embedded}
  {floatAside}
  bind:useMaxWidth
  {isFullSize}
  {customAside}
  {printHeader}
  {printAside}
  {adaptive}
  {hideBefore}
  {hideSearch}
  {hideActions}
  {hideExtra}
  {overflowExtra}
  bind:selectedAside
  on:select={(result) => {
    selectedAside = result.detail
    dispatch('select', result.detail)
  }}
>
  <Component is={presence.component.Presence} props={{ object }} />

  <svelte:fragment slot="beforeTitle">
    <slot name="beforeTitle" />
  </svelte:fragment>

  <svelte:fragment slot="title">
    {#if !withoutTitle}
      {#if $$slots.title}
        <slot name="title" />
      {:else if title}
        <div class="title not-active">{title}</div>
      {/if}
    {/if}
  </svelte:fragment>

  <svelte:fragment slot="presence">
    {#if isPresence}
      <Component is={presence.component.PresenceAvatars} props={{ object, size: 'x-small', limit: 5 }} />
    {/if}
  </svelte:fragment>

  <svelte:fragment slot="pre-utils">
    <slot name="pre-utils" />
  </svelte:fragment>

  <svelte:fragment slot="panel-footer">
    <slot name="panel-footer" />
  </svelte:fragment>

  <svelte:fragment slot="utils">
    {#if isUtils && $$slots.utils}
      <slot name="utils" />
    {/if}
  </svelte:fragment>

  <svelte:fragment slot="header">
    {#if $$slots.header}
      <div class="header-row between">
        {#if $$slots.header}<slot name="header" />{/if}
        <div class="buttons-group xsmall-gap ml-4" style:align-self={'flex-start'}>
          <slot name="tools" />
        </div>
      </div>
    {/if}
    {#if $$slots['custom-attributes'] && isCustomAttr}
      {#if isSub}<div class="header-row"><slot name="custom-attributes" direction="row" /></div>{/if}
    {/if}
    {#if $$slots.subheader}
      <slot name="subheader" />
    {/if}
  </svelte:fragment>

  <svelte:fragment slot="aside">
    {#if $$slots['aside-tabs']}
      <div class="popupPanel-body__aside-tabsheader">
        <slot name="aside-tabs" />
      </div>
    {/if}
    {#if $$slots.actions}
      <div class="popupPanel-body__aside-header">
        {#if $$slots['actions-label']}
          <span class="fs-bold w-27 mr-4"><slot name="actions-label" /></span>
        {:else if $$slots.actions}
          <span class="fs-bold w-27 mr-4" />
        {/if}
        <div class="buttons-group xsmall-gap">
          <slot name="actions" />
        </div>
      </div>
    {/if}
    <Scroller>
      {#if $$slots['custom-attributes'] && isCustomAttr}
        <slot name="custom-attributes" direction="column" />
      {:else if $$slots.attributes}<slot name="attributes" direction="column" />{/if}
      {#if $$slots.aside}<slot name="aside" />{/if}
      <div class="space-divider bottom" />
    </Scroller>
  </svelte:fragment>

  <svelte:fragment slot="post-utils">
    <slot name="post-utils" />
  </svelte:fragment>

  <svelte:fragment slot="extra">
    <slot name="extra" />
  </svelte:fragment>

  <svelte:fragment slot="page-header">
    <slot name="page-header" />
  </svelte:fragment>

  <svelte:fragment slot="page-footer">
    <slot name="page-footer" />
  </svelte:fragment>

  {#if $deviceInfo.isMobile}
    <div bind:this={content} class="popupPanel-body__mobile-content clear-mins" class:max>
      <slot />
      {#if showActivity && mobileScrollElement != null}
        <div class="panel-activity" class:no-print={!printActivity}>
          {#key object._id}
            <Component
              is={activity.component.Activity}
              props={{
                object,
                showCommenInput: !withoutInput,
                shouldScroll: embedded,
                focusIndex: 1000,
                boundary: mobileScrollElement,
                resetBoundaryOnNavigation: false
              }}
            />
          {/key}
        </div>
      {/if}
    </div>
  {:else if withoutContentScroll}
    <div
      bind:this={content}
      class={contentClasses ?? 'popupPanel-body__main-content py-8 clear-mins'}
      class:max
      class:side-content-space={sideContentSpace > 0}
      style:--side-content-space={`${sideContentSpace}px`}
    >
      <slot />
      {#if showActivity}
        <div class="panel-activity" class:no-print={!printActivity}>
          {#key object._id}
            <Component
              is={activity.component.Activity}
              props={{
                object,
                showCommenInput: !withoutInput,
                shouldScroll: embedded,
                focusIndex: 1000,
                boundary: content
              }}
            />
          {/key}
        </div>
      {/if}
    </div>
  {:else}
    <Scroller
      bind:divScroll={content}
      on:divScrollTop={(event) => {
        if (lastHref === pageOf(window.location.href) && event && event.detail !== $PanelScrollTop[lastHref]) {
          $PanelScrollTop[lastHref] = event.detail
        }
      }}
    >
      <div
        class={contentClasses ?? 'popupPanel-body__main-content py-8'}
        class:max
        class:side-content-space={sideContentSpace > 0}
        style:--side-content-space={`${sideContentSpace}px`}
        use:resizeObserver={(element) => {
          activityRef?.onContainerResized?.(element)
        }}
      >
        <slot />
        {#if showActivity}
          <div class="panel-activity" class:no-print={!printActivity}>
            {#key object._id}
              <Component
                is={activity.component.Activity}
                bind:innerRef={activityRef}
                props={{
                  object,
                  showCommenInput: !withoutInput,
                  shouldScroll: embedded,
                  focusIndex: 1000,
                  boundary: content
                }}
              />
            {/key}
          </div>
        {/if}
      </div>
    </Scroller>
  {/if}
</Panel>

<style lang="scss">
  // Keeps the layout of the activity section unchanged; only used to exclude it from printing.
  .panel-activity {
    display: contents;
  }
</style>
