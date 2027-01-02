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
  import { Attachment } from '@hcengineering/attachment'
  import { Ref, type WithLookup } from '@hcengineering/core'
  import { AttachmentImageSize } from '../types'
  import { isSupportedImage } from '../utils'
  import AttachmentPreview from './AttachmentPreview.svelte'

  export let attachments: WithLookup<Attachment>[] = []
  export let savedAttachmentsIds: Ref<Attachment>[] = []
  export let imageSize: AttachmentImageSize | undefined = undefined
  export let videoPreload = false

  $: images = attachments.filter((attachment) => isSupportedImage(attachment.type))
</script>

{#if attachments.length}
  <div class="gallery">
    {#each attachments as attachment}
      <AttachmentPreview
        value={attachment}
        isSaved={savedAttachmentsIds?.includes(attachment._id) ?? false}
        {imageSize}
        {videoPreload}
        {images}
      />
    {/each}
  </div>
{/if}

<style lang="scss">
  .gallery {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
  }
</style>
