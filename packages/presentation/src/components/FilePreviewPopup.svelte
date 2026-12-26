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
  import { Analytics } from '@hcengineering/analytics'
  import { BlobMetadata, SortingOrder, generateId, type Blob, type Ref } from '@hcengineering/core'
  import { getEmbeddedLabel } from '@hcengineering/platform'
  import {
    Button,
    Modal,
    modalStore,
    IconHistory,
    IconScribble,
    showPopup,
    tooltip,
    ButtonIcon,
    IconMaximize,
    IconMinimize,
    IconClose,
    IconNavNext,
    IconNavPrev,
    Label
  } from '@hcengineering/ui'
  import { createEventDispatcher, onDestroy, onMount } from 'svelte'
  import { get } from 'svelte/store'

  import ActionContext from './ActionContext.svelte'
  import FilePreview from './FilePreview.svelte'
  import DownloadFileButton from './DownloadFileButton.svelte'
  import ObjectPopup from './ObjectPopup.svelte'
  import { ComponentExtensions } from '../index'
  import type { DrawingData } from '../drawing'
  import presentation from '../plugin'
  import FileTypeIcon from './FileTypeIcon.svelte'

  export let file: Ref<Blob> | undefined
  export let name: string | undefined = undefined
  export let contentType: string
  export let metadata: BlobMetadata | undefined
  export let props: Record<string, any> & {
    drawings?: any[]
    drawingAvailable?: boolean
    drawingEditable?: boolean
    loadDrawings?: () => Promise<any>
    createDrawing?: (data: any) => Promise<any>
  } = {}

  export let fullSize = false
  export let showIcon = true
  export let navigable = false

  const imagePreview = contentType.trim().toLowerCase().startsWith('image/')
  let expanded = false
  $: if (!imagePreview) expanded = fullSize

  let editedWithoutImageDimensions = false
  let drawingLoading = false
  let drawingLoadFailed = false
  let drawingRequest = 0
  let pendingDrawingSaves: Array<{ file: Ref<Blob> | undefined }> = []
  $: drawingSaving = pendingDrawingSaves.some((save) => save.file === file)
  let preview: HTMLDivElement | undefined
  let previousFocus: HTMLElement | undefined
  let focusScope: HTMLElement | undefined
  let drawings: typeof props.drawings
  let drawingEditable: typeof props.drawingEditable

  const dispatch = createEventDispatcher<{ navigate: -1 | 1, close: void, fullsize: boolean }>()
  const titleId = generateId()

  // Only normalize the title: storage URLs distinguish undefined from an empty filename.
  $: titleName = name ?? ''
  $: ({ drawings, drawingEditable } = props)
  $: void loadDrawings(file, props)
  $: createDrawing = wrapDrawingSave(file, props)

  async function loadDrawings(requestedFile: Ref<Blob> | undefined, drawingProps: typeof props): Promise<void> {
    editedWithoutImageDimensions = false
    const request = ++drawingRequest
    drawingLoading = false
    drawingLoadFailed = false
    if (drawingProps.drawingAvailable !== true || drawingProps.loadDrawings === undefined) return
    drawingLoading = true
    try {
      const result = await drawingProps.loadDrawings()
      if (request !== drawingRequest || requestedFile !== file) return
      drawings = result
    } catch (error) {
      if (request === drawingRequest && requestedFile === file) drawingLoadFailed = true
      Analytics.handleError(error instanceof Error ? error : new Error('Unable to load drawings', { cause: error }))
    } finally {
      if (request === drawingRequest && requestedFile === file) drawingLoading = false
    }
  }

  // Remember who had focus (e.g. a text editor that opened the preview) before the title takes it.
  function rememberFocus(): void {
    const active = document.activeElement
    if (focusScope === undefined || !(active instanceof HTMLElement) || active === document.body) return
    if (!focusScope.contains(active)) previousFocus = active
  }

  // Give focus back only if it is still in the popup or was lost with it, never steal it from elsewhere.
  function restoreFocus(): void {
    if (previousFocus === undefined || !previousFocus.isConnected) return
    const active = document.activeElement
    if (active === null || active === document.body || focusScope?.contains(active) === true) {
      previousFocus.focus({ preventScroll: true })
    }
  }

  onDestroy(() => {
    drawingRequest++
    restoreFocus()
  })

  function wrapDrawingSave(targetFile: Ref<Blob> | undefined, drawingProps: typeof props): typeof props.createDrawing {
    const save = drawingProps.createDrawing
    if (drawingProps.drawingAvailable !== true || save === undefined) return save

    // A drawing board can still save during teardown. Keep its original callback and file.
    return async (data: DrawingData): Promise<unknown> => {
      const pending = { file: targetFile }
      pendingDrawingSaves = [...pendingDrawingSaves, pending]
      try {
        const newDrawing = await save(data)
        if (file === targetFile && drawingProps === props) drawings = [newDrawing, ...(drawings ?? [])]
        return newDrawing
      } finally {
        pendingDrawingSaves = pendingDrawingSaves.filter((entry) => entry !== pending)
      }
    }
  }

  onMount(() => {
    focusScope = preview?.closest<HTMLElement>('.hulyModal-container') ?? preview
    rememberFocus()
    preview?.focus({ preventScroll: true })
    if (!imagePreview || focusScope === undefined) return

    const scope = focusScope
    const owner = get(modalStore).at(-1)
    const isTop = (): boolean =>
      get(modalStore)
        .filter((modal) => modal.type !== 'tooltip' || (modal.kind !== undefined && modal.kind !== 'tooltip'))
        .at(-1) === owner
    let focused: Element | undefined
    function trackFocus(event: FocusEvent): void {
      if (event.target instanceof Element) focused = event.target
    }

    // Removing a focused editor or toolbar control can leave focus on the body without a blur event.
    const observer = new MutationObserver(() => {
      if (focused?.isConnected === false && document.activeElement === document.body && isTop()) {
        preview?.focus({ preventScroll: true })
      }
    })
    function handleBodyKey(event: KeyboardEvent): void {
      if (event.target === document.body && isTop()) handleKeyDown(event)
    }

    observer.observe(scope, { childList: true, subtree: true })
    scope.addEventListener('focusin', trackFocus)
    scope.addEventListener('keydown', handleKeyDown)
    document.body.addEventListener('keydown', handleBodyKey)
    return () => {
      observer.disconnect()
      scope.removeEventListener('focusin', trackFocus)
      scope.removeEventListener('keydown', handleKeyDown)
      document.body.removeEventListener('keydown', handleBodyKey)
    }
  })

  function setExpanded(next: boolean): void {
    expanded = next
    if (!imagePreview) fullSize = next
    dispatch('fullsize', fullSize || next)
  }

  $: hasImageDimensions = (metadata?.originalWidth ?? 0) > 0 && (metadata?.originalHeight ?? 0) > 0
  // Legacy drawings without dimensions store offsets in fitted CSS pixels.
  $: canZoomImage =
    imagePreview &&
    drawingEditable !== true &&
    (props.drawingAvailable !== true ||
      hasImageDimensions ||
      (!drawingLoading && !editedWithoutImageDimensions && (drawings?.length ?? 0) === 0))
  $: previewProps = {
    ...props,
    ...(props.drawingAvailable === true ? { drawings, drawingEditable, createDrawing } : {}),
    popupZoom: canZoomImage ? { expanded, restoreFit: () => setExpanded(false) } : undefined
  }

  function toggleDrawingEdit(): void {
    if (drawingLoading || drawingLoadFailed || drawingSaving) return
    drawingEditable = !(drawingEditable === true)
    if (drawingEditable && !hasImageDimensions) editedWithoutImageDimensions = true
  }

  function navigate(offset: -1 | 1): void {
    if (navigable && drawingEditable !== true) dispatch('navigate', offset)
  }

  function handleKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && event.defaultPrevented) event.stopPropagation()
    const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight'
    if (!horizontal && event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return

    // Let controls handle arrows first. Keep native scrolling without moving the list behind the popup.
    event.stopPropagation()
    if (!horizontal || !navigable || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return

    let element = event.target instanceof HTMLElement ? event.target : undefined
    while (element !== undefined) {
      if (
        element.isContentEditable ||
        ['input', 'textarea', 'select', 'video', 'audio'].includes(element.tagName.toLowerCase())
      ) {
        return
      }
      element = element.parentElement ?? undefined
    }
    event.preventDefault()
    navigate(event.key === 'ArrowLeft' ? -1 : 1)
  }

  function selectCurrentDrawing(ev: MouseEvent): void {
    if (drawings === undefined || drawings.length === 0) {
      // no current means no history
      return
    }
    showPopup(
      ObjectPopup,
      {
        _class: drawings[0]._class,
        selected: drawings[0]._id,
        docQuery: {
          parent: drawings[0].parent
        },
        options: {
          sort: {
            createdOn: SortingOrder.Descending
          }
        },
        searchMode: 'disabled',
        type: 'presenter',
        width: 'auto'
      },
      ev.target as HTMLElement,
      async (result) => {
        if (result !== undefined) {
          drawings = [result]
        }
      }
    )
  }
</script>

<ActionContext context={{ mode: 'browser' }} />
<Modal
  type="type-component"
  adaptive={navigable ? 'default' : 'disabled'}
  padding="0.5rem"
  bottomPadding="0"
  on:fullsize
  on:close={() => {
    dispatch('close')
  }}
>
  <svelte:fragment slot="beforeTitle">
    <ButtonIcon
      icon={IconClose}
      kind="tertiary"
      size="small"
      noPrint
      on:click={() => {
        dispatch('close')
      }}
    />
    <div class="hulyHeader-divider short no-line no-print" />
    <ButtonIcon
      icon={!expanded ? IconMaximize : IconMinimize}
      kind="tertiary"
      size="small"
      noPrint
      on:click={() => {
        setExpanded(!expanded)
        preview?.focus({ preventScroll: true })
      }}
    />
    <div class="hulyHeader-divider short no-print" />
    {#if navigable}
      <ButtonIcon
        icon={IconNavPrev}
        kind="tertiary"
        size="small"
        noPrint
        tooltip={{ label: presentation.string.Previous, direction: 'bottom' }}
        on:click={() => navigate(-1)}
      />
      <ButtonIcon
        icon={IconNavNext}
        kind="tertiary"
        size="small"
        noPrint
        tooltip={{ label: presentation.string.Next, direction: 'bottom' }}
        on:click={() => navigate(1)}
      />
      <div class="hulyHeader-divider short no-print" />
    {/if}
  </svelte:fragment>

  <svelte:fragment slot="title">
    <div
      class="antiTitle icon-wrapper"
      role="heading"
      aria-level="1"
      aria-labelledby={titleId}
      tabindex="-1"
      bind:this={preview}
    >
      {#if showIcon}
        <div class="wrapped-icon">
          <FileTypeIcon name={titleName} />
        </div>
      {/if}
      <span id={titleId} class="wrapped-title" use:tooltip={{ label: getEmbeddedLabel(titleName) }}>
        {#if titleName.trim().length > 0}
          {titleName}
        {:else}
          <Label label={presentation.string.DocumentPreview} />
        {/if}
      </span>
    </div>
  </svelte:fragment>

  <svelte:fragment slot="actions">
    {#if props.drawingAvailable === true}
      {#if drawings !== undefined && drawings.length > 0}
        <Button
          icon={IconHistory}
          kind="icon"
          disabled={drawingLoading || drawingEditable === true}
          showTooltip={{ label: presentation.string.DrawingHistory }}
          on:click={selectCurrentDrawing}
        />
      {/if}
      <Button
        icon={IconScribble}
        kind="icon"
        disabled={drawingLoading || drawingLoadFailed || drawingSaving}
        selected={drawingEditable === true}
        showTooltip={{ label: presentation.string.StartDrawing }}
        on:click={toggleDrawingEdit}
      />
      <div class="buttons-divider" />
    {/if}
    <DownloadFileButton
      {name}
      {file}
      tooltip={props.drawingAvailable === true ? presentation.string.DownloadOriginal : undefined}
    />
    <ComponentExtensions
      extension={presentation.extension.FilePreviewPopupActions}
      props={{
        file,
        name,
        contentType,
        metadata
      }}
    />
  </svelte:fragment>

  {#if file}
    <!-- Destroy the outgoing drawing viewer before passing the next file's props to its replacement. -->
    {#key props.drawingAvailable === true ? file : undefined}
      <FilePreview {file} {contentType} {name} {metadata} props={previewProps} fit />
    {/key}
  {/if}
</Modal>

<style>
  .antiTitle:focus {
    outline: none;
  }
</style>
