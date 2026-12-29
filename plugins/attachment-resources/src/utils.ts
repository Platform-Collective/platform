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
import {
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
import { getMetadata, getResource, setPlatformStatus, Severity, Status, unknownError } from '@hcengineering/platform'
import presentation, {
  authorizationHeaders,
  type FileOrBlob,
  getClient,
  getFileUrl,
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

const MAX_COMPARISON_BYTES = 32 * 1024 * 1024
const MAX_COMPARISON_CANDIDATES = 4
const COMPARISON_TIMEOUT_MS = 5000
const pendingAttachmentChecksums = new WeakMap<File, Uint8Array>()

async function pendingAttachmentChecksum (
  file: File,
  signal: AbortSignal,
  bytes?: ArrayBuffer
): Promise<Uint8Array | undefined> {
  const subtle = globalThis.crypto?.subtle
  if (subtle === undefined) return undefined
  signal.throwIfAborted()
  const cached = pendingAttachmentChecksums.get(file)
  if (cached !== undefined) return cached
  try {
    const input = bytes ?? (await file.arrayBuffer())
    signal.throwIfAborted()
    const result = new Uint8Array(await subtle.digest('SHA-256', input))
    signal.throwIfAborted()
    pendingAttachmentChecksums.set(file, result)
    return result
  } catch {
    signal.throwIfAborted()
    return undefined
  }
}

function bytesMatch (expected: Uint8Array, actual: Uint8Array, offset = 0): boolean {
  if (actual.length > expected.length - offset) return false
  for (let index = 0; index < actual.length; index++) {
    if (actual[index] !== expected[offset + index]) return false
  }
  return true
}

async function matchesStoredFile (
  file: Ref<Blob>,
  expected: Uint8Array,
  signal: AbortSignal
): Promise<boolean | undefined> {
  try {
    const response = await fetch(getFileUrl(file), {
      headers: authorizationHeaders(getMetadata(presentation.metadata.Token)),
      signal
    })
    const reader = response.body?.getReader()
    if (reader === undefined) return undefined
    let offset = 0
    try {
      if (!response.ok) return undefined
      while (true) {
        const { done, value } = await reader.read()
        if (done) return offset === expected.length
        if (!bytesMatch(expected, value, offset)) return false
        offset += value.length
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
  } catch {
    return undefined
  }
}

async function isDuplicateAttachment (
  file: File,
  existing: Iterable<Pick<Attachment, 'file' | 'size'>>,
  pending: Iterable<File>,
  signal: AbortSignal
): Promise<boolean | undefined> {
  const limit = Math.min(MAX_COMPARISON_CANDIDATES, Math.floor(MAX_COMPARISON_BYTES / Math.max(1, file.size)))
  const queued: File[] = []
  let incomplete = false
  for (const other of pending) {
    if (other.size !== file.size) continue
    if (queued.length === limit) {
      incomplete = true
      break
    }
    queued.push(other)
  }
  const stored = new Set<Ref<Blob>>()
  for (const item of existing) {
    // A reference can also be an external link. Only request workspace file IDs here.
    if (item.size !== file.size || item.file === '' || item.file.includes('://') || stored.has(item.file)) continue
    if (queued.length + stored.size === limit) {
      incomplete = true
      break
    }
    stored.add(item.file)
  }
  if (queued.length === 0 && stored.size === 0) return incomplete ? undefined : false

  const comparisonSignal = AbortSignal.any([signal, AbortSignal.timeout(COMPARISON_TIMEOUT_MS)])
  comparisonSignal.throwIfAborted()
  const input = await file.arrayBuffer()
  const bytes = new Uint8Array(input)
  const checksum = queued.length > 0 ? await pendingAttachmentChecksum(file, comparisonSignal, input) : undefined
  for (const other of queued) {
    comparisonSignal.throwIfAborted()
    if (checksum !== undefined) {
      const candidate = await pendingAttachmentChecksum(other, comparisonSignal)
      if (candidate !== undefined) {
        if (bytesMatch(checksum, candidate)) return true
        continue
      }
    }
    const candidate = new Uint8Array(await other.arrayBuffer())
    if (candidate.length === bytes.length && bytesMatch(bytes, candidate)) return true
  }
  for (const id of stored) {
    comparisonSignal.throwIfAborted()
    const match = await matchesStoredFile(id, bytes, comparisonSignal)
    if (match === true) return true
    if (match === undefined) incomplete = true
  }
  return incomplete ? undefined : false
}

export async function confirmAttachmentUpload (
  file: File,
  existing: Iterable<Pick<Attachment, 'file' | 'size'>>,
  pending: Iterable<File>,
  signal: AbortSignal
): Promise<boolean> {
  try {
    const duplicate = await isDuplicateAttachment(file, existing, pending, signal).catch(() => undefined)
    signal.throwIfAborted()
    if (duplicate === undefined) {
      void setPlatformStatus(new Status(Severity.WARNING, attachment.string.AttachmentComparisonUnavailable, {})).catch(
        () => {}
      )
      return true
    }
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
