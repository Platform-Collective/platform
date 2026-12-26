<!--
// Copyright © 2020, 2021 Anticrm Platform Contributors.
// Copyright © 2021, 2024 Hardcore Engineering Inc.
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
  import { Attachment } from '@hcengineering/attachment'
  import { BlobType, WithLookup } from '@hcengineering/core'
  import { ListSelectionProvider } from '@hcengineering/view-resources'
  import { createEventDispatcher } from 'svelte'
  import { AttachmentImageSize } from '../types'
  import { getType, isAttachment, isSupportedImage, showAttachmentPreviewPopup } from '../utils'
  import AttachmentActions from './AttachmentActions.svelte'
  import AttachmentImagePreview from './AttachmentImagePreview.svelte'
  import AttachmentPresenter from './AttachmentPresenter.svelte'
  import AttachmentVideoPreview from './AttachmentVideoPreview.svelte'
  import AudioPlayer from './AudioPlayer.svelte'

  export let value: WithLookup<Attachment> | BlobType
  export let isSaved: boolean = false
  export let listProvider: ListSelectionProvider | undefined = undefined
  export let images: Array<WithLookup<Attachment> | BlobType> | undefined = undefined
  export let imageSize: AttachmentImageSize = 'auto'
  export let removable: boolean = false
  export let videoPreload = false

  // eslint-disable-next-line svelte/require-event-dispatcher-types
  const dispatch = createEventDispatcher()

  let hovered = false
  let failedPreview: typeof value | undefined

  $: type = getType(value.type)

  function openPreview(): void {
    if (listProvider !== undefined && isAttachment(value)) listProvider.updateFocus(value)
    const imageIndex = images?.indexOf(value) ?? -1
    const popupInfo =
      imageIndex < 0 ? showAttachmentPreviewPopup(value) : showAttachmentPreviewPopup(value, true, images, imageIndex)
    dispatch('open', popupInfo.id)
  }

  function handlePreviewError(): void {
    failedPreview = value
  }
</script>

{#if type === 'video'}
  <div class="content buttonContainer flex-center" class:hovered>
    <AttachmentVideoPreview {value} preload={videoPreload} />
    <div class="actions">
      <AttachmentActions bind:hovered attachment={value} {isSaved} {removable} />
    </div>
  </div>
{:else if value.metadata?.thumbnail !== undefined || isSupportedImage(value.type) || (type === 'image' && failedPreview !== value)}
  <!-- svelte-ignore a11y-click-events-have-key-events -->
  <!-- svelte-ignore a11y-no-static-element-interactions -->
  <div class="content image flex-center buttonContainer cursor-pointer" class:hovered on:click={openPreview}>
    <AttachmentImagePreview {value} size={imageSize} on:error={handlePreviewError} />
    <div class="actions">
      <AttachmentActions bind:hovered attachment={value} {isSaved} {removable} {openPreview} />
    </div>
  </div>
{:else if type === 'audio'}
  <div class="buttonContainer" class:hovered>
    <AudioPlayer {value} />
    <div class="actions" style:padding="0.125rem 0.25rem">
      <AttachmentActions attachment={value} {isSaved} {removable} />
    </div>
  </div>
{:else}
  <div class="flex buttonContainer extraWidth" class:hovered>
    <AttachmentPresenter {value} />
    <div class="actions">
      <AttachmentActions bind:hovered attachment={value} {isSaved} {removable} />
    </div>
  </div>
{/if}

<style lang="scss">
  .buttonContainer {
    position: relative;
    width: fit-content;
    height: fit-content;

    &.extraWidth {
      padding-right: 2.5rem;
    }

    .actions {
      visibility: hidden;
      position: absolute;
      top: 0.25rem;
      right: 0.25rem;
      padding: 0.125rem;
      background-color: var(--theme-comp-header-color);
      border: 1px solid var(--theme-divider-color);
      border-radius: 0.375rem;
    }
  }

  .buttonContainer {
    &:hover,
    &.hovered {
      .actions {
        visibility: visible;
      }
    }
  }

  .content {
    max-width: 25rem;
    max-height: 25rem;
    scroll-snap-align: start;

    &.image {
      max-width: min(25rem, 100%);
    }
  }
</style>
