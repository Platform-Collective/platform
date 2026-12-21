<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { type Attrs, getImagePreviewType, isFileId, isWorkspaceFileId } from '@hcengineering/text'
  import type { Blob, Ref } from '@hcengineering/core'
  import { getFileUrl, getPlatformFileId } from '../../file'
  import { getSrcSet } from '../../preview'
  import { type ImagePreview, openImagePreview } from '../../image-preview'
  import BrokenImage from './BrokenImage.svelte'

  export let attrs: Attrs
  export let compact = false

  function getSource(attrs: Attrs): string | undefined {
    return attrs.src != null && attrs.src !== '' ? String(attrs.src) : undefined
  }

  function getFileId(attrs: Attrs): string | undefined {
    if (isFileId(attrs['file-id'])) return attrs['file-id']
    const fileId = getPlatformFileId(getSource(attrs) ?? '')
    return isFileId(fileId) ? fileId : undefined
  }

  function isWebUrl(value: string | undefined): value is string {
    return value !== undefined && /^https?:\/\//i.test(value)
  }

  function resolveImage(attrs: Attrs, compact: boolean): { src?: string, srcset?: string } {
    const source = getSource(attrs)
    const fileId = getFileId(attrs)
    if (fileId === undefined) return { src: source }

    try {
      return {
        src: getFileUrl(fileId),
        srcset: compact ? getSrcSet(fileId as Ref<Blob>, 32, 32) : undefined
      }
    } catch {
      // Viewers also run before file storage is configured (e.g. standalone HTML previews).
      return { src: source }
    }
  }

  // Full inline images stored in the workspace open in the file preview, as in the editor.
  // Compact thumbnails and images from other addresses stay plain images.
  function getPreview(attrs: Attrs, compact: boolean): ImagePreview | undefined {
    if (compact) return undefined
    const file = getFileId(attrs)
    if (!isWorkspaceFileId(file)) return undefined
    return {
      file,
      name: attrs.alt != null ? String(attrs.alt) : '',
      contentType: getImagePreviewType(attrs['data-file-type']),
      metadata: attrs.width != null ? { originalWidth: attrs.width } : {}
    }
  }

  function savedAspectRatio(width: string | undefined, height: string | undefined): string | undefined {
    const savedWidth = Number(width)
    const savedHeight = Number(height)
    if (!Number.isFinite(savedWidth) || savedWidth <= 0 || !Number.isFinite(savedHeight) || savedHeight <= 0) return
    return `${savedWidth} / ${savedHeight}`
  }

  let failed = false
  let image: ReturnType<typeof resolveImage>
  $: {
    image = resolveImage(attrs, compact)
    failed = false
  }
  // Only plain web URLs become download links; other schemes (javascript:, data:) are never navigable.
  $: downloadHref = isWebUrl(image.src) ? image.src : undefined
  $: alt = attrs.alt != null ? String(attrs.alt) : undefined
  $: width = attrs.width != null ? String(attrs.width) : undefined
  $: height = attrs.height != null ? String(attrs.height) : undefined
  $: aspectRatio = compact ? undefined : savedAspectRatio(width, height)
  $: preview = getPreview(attrs, compact)

  function open(event: Event): void {
    if (preview === undefined) return
    event.preventDefault()
    event.stopPropagation()
    void openImagePreview(preview)
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' || event.key === ' ') open(event)
  }
</script>

{#if failed}
  <BrokenImage {alt} href={downloadHref} />
{:else if preview !== undefined}
  <img
    class="image-preview-trigger"
    class:auto-height={!compact && width !== undefined}
    style:aspect-ratio={aspectRatio}
    src={image.src}
    srcset={image.srcset}
    {alt}
    {width}
    {height}
    role="button"
    tabindex="0"
    on:click={open}
    on:keydown={onKeydown}
    on:error={() => (failed = true)}
  />
{:else}
  <img
    class:auto-height={!compact && width !== undefined}
    style:aspect-ratio={aspectRatio}
    src={image.src}
    srcset={image.srcset}
    {alt}
    {width}
    {height}
    on:error={() => (failed = true)}
  />
{/if}

<style lang="scss">
  img {
    max-width: 100%;
  }

  img.auto-height {
    height: auto;
  }

  .image-preview-trigger {
    cursor: zoom-in;

    &:focus-visible {
      outline: 2px solid var(--primary-button-outline);
      outline-offset: 2px;
    }
  }
</style>
