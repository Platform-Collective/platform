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
  import { type Blob, type Ref, type BlobMetadata } from '@hcengineering/core'
  import presentation, {
    DrawingBoard,
    getBlobRef,
    imagePreviewZoom,
    imageSizeToRatio
  } from '@hcengineering/presentation'
  import { Label, Loading } from '@hcengineering/ui'

  export let value: Ref<Blob>
  export let name: string
  export let metadata: BlobMetadata | undefined
  export let fit: boolean = false

  export let popupZoom: { expanded: boolean, restoreFit: () => void } | undefined = undefined

  export let drawingAvailable: boolean
  export let drawingEditable: boolean
  export let drawings: any
  export let createDrawing: (data: any) => Promise<any>

  export let setLoading: ((loading: boolean) => void) | undefined = undefined

  $: originalWidth = metadata?.originalWidth
  $: originalHeight = metadata?.originalHeight
  $: pixelRatio = metadata?.pixelRatio ?? 1

  $: imageWidth = originalWidth != null ? imageSizeToRatio(originalWidth, pixelRatio) : undefined
  $: imageHeight = originalHeight != null ? imageSizeToRatio(originalHeight, pixelRatio) : undefined

  $: width = imageWidth != null ? `min(${imageWidth}px, 100%)` : '100%'
  $: height = imageHeight != null ? `min(${imageHeight}px, ${fit ? '100%' : '80vh'})` : '100%'

  $: gestures = popupZoom !== undefined && !drawingEditable
  $: expanded = gestures && popupZoom?.expanded === true

  let loading = true
  let failed = false
  function _setLoading(newState: boolean): void {
    loading = newState
    setLoading?.(loading)
  }

  $: if (value !== undefined) {
    failed = false
    _setLoading(true)
  }
</script>

{#await getBlobRef(value, name) then blobRef}
  {#if failed}
    <div class="flex-center w-full h-full clear-mins" role="status">
      <Label label={presentation.string.FailedToPreview} />
    </div>
  {:else}
    {#if loading}
      <div class="flex-center w-full h-full clear-mins">
        <Loading />
      </div>
    {/if}
    <div
      class="image-viewer"
      class:gestures
      class:expanded
      use:imagePreviewZoom={{
        file: value,
        enabled: gestures,
        expanded,
        restoreFit: popupZoom?.restoreFit,
        originalWidth,
        pixelRatio
      }}
    >
      <div class="image-zoom-layer">
        <DrawingBoard
          {imageWidth}
          {imageHeight}
          {drawings}
          {createDrawing}
          active={drawingAvailable && !loading}
          readonly={drawingAvailable && !drawingEditable}
          class="flex-center clear-mins w-full h-full"
          style={expanded ? 'width:max-content;height:max-content' : `max-width:${width};max-height:${height}`}
        >
          <img
            on:load={() => {
              _setLoading(false)
            }}
            on:error={() => {
              failed = true
              _setLoading(false)
            }}
            class="object-contain mx-auto"
            style:max-width={expanded ? 'none' : width}
            style:max-height={expanded ? 'none' : height}
            src={blobRef.src}
            srcset={blobRef.srcset}
            alt={name}
            style:height={loading ? '0' : ''}
          />
        </DrawingBoard>
      </div>
    </div>
  {/if}
{/await}

<style>
  .image-viewer,
  .image-zoom-layer {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
  }

  .image-viewer {
    overflow: hidden;
  }

  .gestures {
    touch-action: none;
    user-select: none;
  }

  .gestures img {
    -webkit-user-drag: none;
  }

  .gestures .image-zoom-layer {
    transform-origin: 0 0;
  }

  .expanded {
    align-items: safe center;
    justify-content: safe center;
    overflow: auto;
  }

  .expanded .image-zoom-layer {
    flex-shrink: 0;
    width: max-content;
    height: max-content;
  }

  .image-viewer[data-preview-zoomed] {
    overflow: hidden;
    cursor: grab;
  }

  .image-viewer[data-preview-zoomed]:active {
    cursor: grabbing;
  }
</style>
