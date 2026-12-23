//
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
//

import { type Attachment } from '@hcengineering/attachment'
import core, {
  type BlobMetadata,
  type Blob,
  type Class,
  type TxOperations as Client,
  type Data,
  type Doc,
  type Ref,
  type Space,
  type WithLookup,
  type BlobType
} from '@hcengineering/core'
import { getResource, setPlatformStatus, unknownError } from '@hcengineering/platform'
import {
  calculateContentSha256,
  type FileOrBlob,
  getClient,
  getPreviewAlignment,
  MessageBox,
  uploadFile,
  UploadRestrictedError
} from '@hcengineering/presentation'
import { closeTooltip, showPopup, type PopupResult } from '@hcengineering/ui'
import workbench, { type WidgetTab } from '@hcengineering/workbench'
import view from '@hcengineering/view'

import attachment from './plugin'
import AttachmentPreviewPopup from './components/AttachmentPreviewPopup.svelte'
import { Analytics } from '@hcengineering/analytics'
import { getBoundedImageDimensions, type ImageDimensions } from './image'

const UPLOAD_RESTRICTED_EVENT = 'attachment.UploadRestricted'

/**
 * Common dispatcher for errors raised inside an upload pipeline.
 * Currently just delegates to the platform's generic error toast.
 *
 * @public
 */
export async function handleUploadError (err: unknown): Promise<void> {
  if (err instanceof UploadRestrictedError) {
    Analytics.handleEvent(UPLOAD_RESTRICTED_EVENT, { reason: err.reason })
  }
  await setPlatformStatus(unknownError(err))
}

function normalizeContentIdentifier (value: unknown): string | undefined {
  return typeof value === 'string' ? value.trim().toLowerCase().replace(/^w\//, '').replace(/^"|"$/g, '') : undefined
}

export async function confirmAttachmentUpload (
  client: Pick<Client, 'findAll'>,
  file: File,
  existing: Iterable<Pick<Attachment, 'file' | 'size' | 'metadata'>>,
  pending: Iterable<File>,
  signal: AbortSignal
): Promise<boolean> {
  try {
    // Cache the digest on the original File even when there are no other candidates.
    const digest = await calculateContentSha256(file, signal)
    signal.throwIfAborted()
    if (digest === undefined) return true

    const candidates = Array.from(existing).filter((item) => item.size === file.size)
    let duplicate = candidates.some((item) => normalizeContentIdentifier(item.metadata?.sha256) === digest)
    if (!duplicate) {
      for (const other of pending) {
        if (other.size === file.size && (await calculateContentSha256(other, signal)) === digest) {
          duplicate = true
          break
        }
      }
    }
    if (!duplicate) {
      const legacy = candidates.filter((item) => item.file.length > 0 && item.metadata?.sha256 === undefined)
      if (legacy.length > 0) {
        // Datalake derives its blob ETag from the first sixteen bytes of the SHA-256 digest.
        const etag = digest.slice(0, 32).replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5')
        const matches = (value: unknown): boolean => {
          const identifier = normalizeContentIdentifier(value)
          return identifier === digest || identifier === etag
        }
        duplicate = legacy.some((item) => matches(item.metadata?.etag))
        if (!duplicate) {
          const ids = [...new Set(legacy.map(({ file }) => file))]
          const blobs = await client.findAll(core.class.Blob, { _id: { $in: ids } })
          duplicate = blobs.some((blob) => blob.size === file.size && matches(blob.etag))
        }
      }
    }
    signal.throwIfAborted()
    if (!duplicate) return true

    let cancel: (() => void) | undefined
    try {
      return await new Promise<boolean>((resolve) => {
        const popup = showPopup(
          MessageBox,
          {
            label: attachment.string.Attachments,
            message: attachment.string.FileAlreadyAttached,
            okLabel: attachment.string.AttachAnyway
          },
          'top',
          (result: unknown) => {
            resolve(result === true && !signal.aborted)
          }
        )
        cancel = () => {
          resolve(false)
          popup.close()
        }
        signal.addEventListener('abort', cancel, { once: true })
        if (signal.aborted) cancel()
      })
    } finally {
      if (cancel !== undefined) signal.removeEventListener('abort', cancel)
    }
  } catch (error) {
    if (!signal.aborted) await handleUploadError(error)
    return false
  }
}

export async function createAttachments (
  client: Client,
  list: FileList,
  attachTo: { objectClass: Ref<Class<Doc>>, space: Ref<Space>, objectId: Ref<Doc> },
  attachmentClass: Ref<Class<Attachment>> = attachment.class.Attachment,
  extraData: Partial<Data<Attachment>> = {}
): Promise<void> {
  try {
    for (let index = 0; index < list.length; index++) {
      const file = list.item(index)
      if (file !== null) {
        const { uuid, metadata } = await uploadFile(file)
        await createAttachment(client, uuid, file.name, file, metadata, attachTo, attachmentClass, extraData)
      }
    }
  } catch (err: any) {
    await handleUploadError(err)
  }
}

export async function createAttachment (
  client: Client,
  uuid: Ref<Blob>,
  name: string,
  file: FileOrBlob,
  metadata: BlobMetadata,
  attachTo: { objectClass: Ref<Class<Doc>>, space: Ref<Space>, objectId: Ref<Doc> },
  attachmentClass: Ref<Class<Attachment>> = attachment.class.Attachment,
  extraData: Partial<Data<Attachment>> = {}
): Promise<void> {
  const { objectClass, objectId, space } = attachTo
  try {
    await client.addCollection(attachmentClass, space, objectId, objectClass, 'attachments', {
      ...extraData,
      name,
      file: uuid,
      type: file.type,
      size: file.size,
      lastModified: file instanceof File ? file.lastModified : Date.now(),
      metadata
    })
  } catch (err: any) {
    await setPlatformStatus(unknownError(err))
  }
}

export function getType (
  type: string
): 'image' | 'text' | 'json' | 'video' | 'audio' | 'pdf' | 'link-preview' | 'other' {
  if (type.startsWith('image/')) {
    return 'image'
  }
  if (type.startsWith('audio/')) {
    return 'audio'
  }
  if (type.startsWith('video/')) {
    return 'video'
  }
  if (type.includes('application/pdf')) {
    return 'pdf'
  }
  if (type.includes('application/json')) {
    return 'json'
  }
  if (type.startsWith('text/')) {
    return 'text'
  }
  if (type.includes('application/link-preview')) {
    return 'link-preview'
  }
  return 'other'
}

export async function openAttachmentInSidebar (value: Attachment | BlobType): Promise<void> {
  closeTooltip()
  await openFilePreviewInSidebar(value.file, value.name, value.type, value.metadata)
}

export async function openFilePreviewInSidebar (
  file: Ref<Blob>,
  name: string,
  contentType: string,
  metadata?: BlobMetadata
): Promise<void> {
  const client = getClient()
  const widget = client.getModel().findAllSync(workbench.class.Widget, { _id: attachment.ids.PreviewWidget })[0]
  const createFn = await getResource(workbench.function.CreateWidgetTab)
  let icon = attachment.icon.Attachment

  if (contentType.startsWith('image/')) {
    icon = view.icon.Image
  } else if (contentType.startsWith('video/')) {
    icon = view.icon.Video
  } else if (contentType.startsWith('audio/')) {
    icon = view.icon.Audio
  } else {
    icon = view.icon.File
  }

  const tab: WidgetTab = {
    id: file,
    icon,
    name,
    data: { file, name, contentType, metadata }
  }
  await createFn(widget, tab, true)
}

export function isAttachment (value: Attachment | BlobType): value is WithLookup<Attachment> {
  return (value as Attachment)._id !== undefined
}

export function showAttachmentPreviewPopup (
  value: WithLookup<Attachment> | BlobType,
  fullSize: boolean = true
): PopupResult {
  closeTooltip()
  return showPopup(AttachmentPreviewPopup, { value, fullSize }, getPreviewAlignment(value.type ?? ''))
}

export function getImageDimensions (
  size: { width: number, height: number },
  maxRem: { maxWidth: number, minWidth: number, maxHeight: number, minHeight: number }
): ImageDimensions {
  const fontSize = parseFloat(getComputedStyle(document.documentElement).fontSize)
  return getBoundedImageDimensions(size, {
    maxWidth: maxRem.maxWidth * fontSize,
    minWidth: maxRem.minWidth * fontSize,
    maxHeight: maxRem.maxHeight * fontSize,
    minHeight: maxRem.minHeight * fontSize
  })
}

export { sortAttachments } from './attachmentOrder'
