// SPDX-License-Identifier: EPL-2.0

import type { Blob, BlobMetadata, Ref } from '@hcengineering/core'

/** What the full-size preview needs to show an inline image of a message or description. */
export interface ImagePreview {
  file: Ref<Blob>
  name: string
  contentType: string
  metadata: BlobMetadata | undefined
}

/**
 * Opens an inline image in the same full-size preview the editor opens on double click.
 * The popup runtime is loaded on first use, so the markup viewers stay free of it until an image is clicked.
 */
export async function openImagePreview (preview: ImagePreview): Promise<void> {
  const [{ showPopup }, { default: FilePreviewPopup }] = await Promise.all([
    import('@hcengineering/ui'),
    import('./components/FilePreviewPopup.svelte')
  ])
  showPopup(FilePreviewPopup, { ...preview, fullSize: true, showIcon: false }, 'centered')
}
