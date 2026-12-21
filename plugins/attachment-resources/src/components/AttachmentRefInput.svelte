<!--
// Copyright © 2022, 2025 Hardcore Engineering Inc.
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
<script context="module" lang="ts">
  import type { Attachment as AttachmentDoc } from '@hcengineering/attachment'
  import type { Ref as DocRef } from '@hcengineering/core'

  interface AttachmentRemoval {
    id: DocRef<AttachmentDoc>
    remove: () => Promise<void>
    running?: boolean
  }

  // Composers for the same parent can retry cleanup even after an edit closes.
  type RemovalQueue = Map<DocRef<AttachmentDoc>, AttachmentRemoval>
  const removalQueues = new Map<string, RemovalQueue>()
</script>

<script lang="ts">
  import { Attachment, AttachmentMetadata } from '@hcengineering/attachment'
  import {
    Blob as PlatformBlob,
    BlobMetadata,
    Class,
    Doc,
    IdMap,
    Markup,
    PersonId,
    RateLimiter,
    Ref,
    SortingOrder,
    Space,
    generateId,
    toIdMap
  } from '@hcengineering/core'
  import { Asset, IntlString, getResource, setPlatformStatus, unknownError } from '@hcengineering/platform'
  import {
    DraftController,
    canDisplayLinkPreview,
    createQuery,
    deleteFile,
    draftsStore,
    fetchLinkPreviewDetails,
    getClient,
    getClientWithTxErrors,
    getCurrentWorkspaceUuid,
    getFileUrl,
    getFileUploadContext,
    getImageWidth,
    isInlineImageType,
    isLinkPreviewEnabled,
    uploadFile,
    LinkPreviewAttachmentMetadata,
    generateFileId,
    type FileUploadContext
  } from '@hcengineering/presentation'
  import { EmptyMarkup, isEmptyMarkup, jsonToMarkup, MarkupNodeType } from '@hcengineering/text'
  import textEditor, { type RefAction } from '@hcengineering/text-editor'
  import { AttachIcon, ReferenceInput } from '@hcengineering/text-editor-resources'
  import { Loading, type AnySvelteComponent } from '@hcengineering/ui'
  import {
    type FileUploadCallbackParams,
    type UploadHandlerDefinition,
    getUploadHandlers
  } from '@hcengineering/uploader'
  import { createEventDispatcher, onDestroy, tick } from 'svelte'
  import attachment from '../plugin'
  import { diffLinkPreviewUrls, getLinkPreviewUrls } from '../linkPreviewUrls'
  import { getInlineImageFiles, getVisibleAttachments, reconcileInlineAttachments } from '../attachment-files'
  import AttachmentPresenter from './AttachmentPresenter.svelte'

  export let objectId: Ref<Doc>
  export let space: Ref<Space>
  export let _class: Ref<Class<Doc>>
  export let docId: Ref<Doc> | undefined = undefined
  export let docClass: Ref<Class<Doc>> | undefined = undefined
  export let content: Markup = EmptyMarkup
  export let iconSend: Asset | AnySvelteComponent | undefined = undefined
  export let labelSend: IntlString | undefined = undefined
  export let showSend = true
  export let showActions = true
  export let focusable = false
  export let shouldSaveDraft: boolean = false
  export let attachments: IdMap<Attachment> = new Map()
  export let confirmMessage: ((data: { message: Markup, attachments: number }) => Promise<boolean>) | undefined =
    undefined
  export let loading = false
  export let inlineImages = false
  export let focusIndex: number = -1
  export let autofocus = false
  export function submit(): void {
    refInput.submit()
  }
  export function appendMarkup(markup: Markup): void {
    if (loading || submitting) return
    refInput.appendMarkup(markup)
  }
  export let placeholder: IntlString | undefined = undefined
  export let extraActions: RefAction[] = []
  export let emojiAction: RefAction | undefined = undefined
  export let boundary: HTMLElement | undefined = undefined
  export let skipAttachmentsPreload = false
  export let onKeyDown: ((event: KeyboardEvent) => boolean) | undefined = undefined

  let refInput: ReferenceInput

  let inputFile: HTMLInputElement
  let saved = false
  const dispatch = createEventDispatcher<{
    update: { message: Markup, attachments: number }
    message: { message: Markup, attachments: number }
    focus: void
  }>()

  const client = getClient()
  const writeClient = getClientWithTxErrors()
  const localRemovals: RemovalQueue = new Map()
  const query = createQuery()

  $: draftKey = `${objectId}_attachments`
  $: draftController = new DraftController<Record<Ref<Attachment>, Attachment>>(draftKey)

  let draftAttachments: Record<Ref<Attachment>, Attachment> | undefined = undefined
  let originalAttachments: Set<Ref<Attachment>> = new Set<Ref<Attachment>>()
  const newAttachments: Set<Ref<Attachment>> = new Set<Ref<Attachment>>()
  const removedAttachments: Set<Attachment> = new Set<Attachment>()
  const maxLinkPreviewCount = 3
  const urlSet = new Set<string>()
  // Urls found in the message text, mapped to the link preview attachment created for them
  const previewUrls = new Map<string, Ref<Attachment> | undefined>()
  // A request belongs to one occurrence of a URL, not to a later removal/re-add.
  const previewRequests = new Map<string, symbol>()
  const previewRestores = new Map<Ref<Attachment>, symbol>()
  let previewTextKnown = false
  let previewObjectId: Ref<Doc> | undefined

  let fileUploads = 0
  let disposed = false
  let submitting = false
  const savedDuringEdit = new Set<Ref<Attachment>>()
  const knownInlineFiles = new Set<Ref<PlatformBlob>>()
  const uploadContexts = new Map<Ref<PlatformBlob>, FileUploadContext>()

  let loadingLinks = false

  let refContainer: HTMLElement

  const existingAttachmentsQuery = createQuery()
  let existingAttachments: Ref<Attachment>[] = []
  let existingAttachmentsReady: Promise<void> = Promise.resolve()
  let finishExistingAttachmentsQuery: (() => void) | undefined
  const unresolvedDraftAttachments = new Set<Ref<Attachment>>()

  function markExistingAttachments(ids: Iterable<Ref<Attachment>>): void {
    for (const id of ids) {
      if (unresolvedDraftAttachments.delete(id)) {
        originalAttachments.add(id)
        newAttachments.delete(id)
      }
    }
  }

  async function resolveDraftAttachment(id: Ref<Attachment>): Promise<boolean> {
    if (!unresolvedDraftAttachments.has(id)) return true
    while (unresolvedDraftAttachments.has(id) && !disposed) {
      await tick()
      await existingAttachmentsReady
    }
    return !unresolvedDraftAttachments.has(id)
  }

  $: if (
    Array.from(new Set([...attachments.keys(), ...Array.from(removedAttachments).map((item) => item._id)])).length > 0
  ) {
    const previousReady = existingAttachmentsReady
    const previousFinish = finishExistingAttachmentsQuery
    let finish = (): void => {}
    existingAttachmentsReady = new Promise<void>((resolve) => {
      finish = resolve
    })
    finishExistingAttachmentsQuery = finish
    const queried = existingAttachmentsQuery.query(
      attachment.class.Attachment,
      {
        space,
        attachedTo: objectId,
        attachedToClass: _class,
        _id: {
          $in: Array.from(new Set([...attachments.keys(), ...Array.from(removedAttachments).map((item) => item._id)]))
        }
      },
      (res) => {
        existingAttachments = res.map((p) => {
          if (p.type === 'application/link-preview' && typeof p.metadata?.url === 'string') {
            urlSet.add(getUrlKey(p.metadata.url))
          }
          return p._id
        })
        markExistingAttachments(existingAttachments)
        unresolvedDraftAttachments.clear()
        finish()
        if (finishExistingAttachmentsQuery === finish) finishExistingAttachmentsQuery = undefined
      }
    )
    if (queried === false) {
      existingAttachmentsReady = previousReady
      finishExistingAttachmentsQuery = previousFinish
      if (previousFinish === undefined) {
        markExistingAttachments(existingAttachments)
        unresolvedDraftAttachments.clear()
        existingAttachmentsReady = Promise.resolve()
      }
    } else {
      previousFinish?.()
    }
  } else {
    existingAttachments = []
    unresolvedDraftAttachments.clear()
    finishExistingAttachmentsQuery?.()
    finishExistingAttachmentsQuery = undefined
    existingAttachmentsReady = Promise.resolve()
    existingAttachmentsQuery.unsubscribe()
  }

  function isValidUrl(s: string): boolean {
    let url: URL
    try {
      url = new URL(s)
    } catch {
      return false
    }
    return url.protocol.startsWith('http')
  }

  function getUrlKey(s: string): string {
    return s
  }

  function restoreLinkPreviewUrls(docs: Iterable<Attachment>): void {
    const restored = Array.from(docs)
    for (const [url, _id] of getLinkPreviewUrls(restored)) {
      previewRequests.delete(url)
      previewUrls.set(url, _id)
      urlSet.add(getUrlKey(url))
    }
    for (const doc of restored) {
      if (doc.type !== 'application/link-preview' || doc.metadata?.url || previewRestores.has(doc._id)) continue
      const request = Symbol(doc._id)
      previewRestores.set(doc._id, request)
      void restoreLegacyLinkPreview(doc, objectId, request)
    }
  }

  async function restoreLegacyLinkPreview(doc: Attachment, sourceObjectId: Ref<Doc>, request: symbol): Promise<void> {
    try {
      const response = await fetch(getFileUrl(doc.file), { signal: AbortSignal.timeout(5000) })
      if (!response.ok) return
      const meta = await response.json()
      if (
        objectId !== sourceObjectId ||
        previewRestores.get(doc._id) !== request ||
        (attachments.get(doc._id) !== doc && !removedAttachments.has(doc))
      ) {
        return
      }
      if (typeof meta?.url !== 'string' || !isValidUrl(meta.url)) return
      // Read the original blob, never refetch metadata from the remote website.
      const metadata = { ...doc.metadata, url: meta.url }
      doc.metadata = metadata
      previewRequests.delete(meta.url)
      previewUrls.set(meta.url, removedAttachments.has(doc) ? undefined : doc._id)
      urlSet.add(getUrlKey(meta.url))
      saveDraft()
      if (originalAttachments.has(doc._id)) {
        await client.updateCollection(
          doc._class,
          doc.space,
          doc._id,
          doc.attachedTo,
          doc.attachedToClass,
          doc.collection,
          { metadata }
        )
      }
    } catch (err: any) {
      console.error('Failed to restore legacy link preview', err)
    } finally {
      if (objectId === sourceObjectId && previewRestores.get(doc._id) === request) {
        previewRestores.delete(doc._id)
        if (previewTextKnown) updateLinkPreview()
      }
    }
  }

  $: objectId && updateAttachments(objectId)
  // Declared after the attachment update above, so a draft restored in the same flush is visible.
  $: inlineFiles = inlineImages ? getInlineImageFiles(content) : new Set<Ref<PlatformBlob>>()
  $: inlineFiles.forEach((file) => knownInlineFiles.add(file))
  $: visibleAttachments = getVisibleAttachments(attachments.values(), inlineFiles, inlineImages)

  async function updateAttachments(objectId: Ref<Doc>): Promise<void> {
    unresolvedDraftAttachments.clear()
    if (previewObjectId !== objectId) {
      previewObjectId = objectId
      saved = false
      previewRestores.clear()
      previewTextKnown = false
      previewUrls.clear()
      previewRequests.clear()
      urlSet.clear()
    }
    draftAttachments = $draftsStore[draftKey]
    if (draftAttachments && shouldSaveDraft) {
      attachments = new Map()
      newAttachments.clear()
      unresolvedDraftAttachments.clear()
      Object.entries(draftAttachments).map((file) => {
        return attachments.set(file[0] as Ref<Attachment>, file[1])
      })
      Object.entries(draftAttachments).map((file) => {
        unresolvedDraftAttachments.add(file[0] as Ref<Attachment>)
        return newAttachments.add(file[0] as Ref<Attachment>)
      })
      originalAttachments.clear()
      removedAttachments.clear()
      urlSet.clear()
      previewUrls.clear()
      previewRequests.clear()
      restoreLinkPreviewUrls(attachments.values())
      query.unsubscribe()
    } else if (!skipAttachmentsPreload) {
      query.query(
        attachment.class.Attachment,
        {
          attachedTo: objectId
        },
        (res) => {
          if (previewObjectId !== objectId) return
          const refreshed = toIdMap(res)
          const original = new Set(res.map((item) => item._id))
          if (inlineImages) {
            for (const item of attachments.values()) {
              if (item.attachedTo !== objectId) continue
              if (newAttachments.has(item._id) || (savedDuringEdit.has(item._id) && !refreshed.has(item._id))) {
                refreshed.set(item._id, item)
              }
              if (savedDuringEdit.has(item._id)) original.add(item._id)
            }
            for (const item of removedAttachments) {
              if (item.attachedTo !== objectId) continue
              if (savedDuringEdit.has(item._id) || originalAttachments.has(item._id)) original.add(item._id)
              refreshed.delete(item._id)
            }
          }
          originalAttachments = original
          attachments = refreshed
          restoreLinkPreviewUrls(attachments.values())
        },
        { sort: { createdOn: SortingOrder.Ascending, _id: SortingOrder.Ascending } }
      )
    } else {
      attachments = new Map()
      newAttachments.clear()
      originalAttachments.clear()
      removedAttachments.clear()
      urlSet.clear()
      previewUrls.clear()
      previewRequests.clear()
      query.unsubscribe()
    }
  }

  function saveDraft(): void {
    if (shouldSaveDraft) {
      draftAttachments = Object.fromEntries(attachments)
      draftController.save(draftAttachments)
    }
  }

  async function createAttachment(file: File, meta?: AttachmentMetadata): Promise<Ref<Attachment> | undefined> {
    try {
      const context = getFileUploadContext()
      const { uuid, metadata } = await uploadFile(file, undefined, context)
      uploadContexts.set(uuid, context)
      return await _createAttachment(uuid, file.name, file, meta ?? metadata)
    } catch (err: any) {
      void setPlatformStatus(unknownError(err))
    }
  }

  async function deleteUploadedFile(file: Ref<PlatformBlob>): Promise<void> {
    const context = uploadContexts.get(file)
    await deleteFile(file, context?.workspace, context?.token)
    uploadContexts.delete(file)
  }

  async function insertInlineImage(
    uuid: Ref<PlatformBlob>,
    file: File,
    metadata: BlobMetadata | undefined,
    width: number | undefined
  ): Promise<void> {
    try {
      const _id = await _createAttachment(uuid, file.name, file, { ...metadata, inlineImage: true })
      if (_id === undefined) {
        await deleteUploadedFile(uuid)
        return
      }
      if (disposed) return
      refInput.insertMarkup(
        jsonToMarkup({
          type: MarkupNodeType.image,
          attrs: {
            'file-id': uuid,
            'data-file-type': file.type,
            alt: file.name,
            title: file.name,
            width
          }
        })
      )
      await tick()
    } catch (err) {
      void setPlatformStatus(unknownError(err))
    }
  }

  async function _createAttachment(
    file: Ref<PlatformBlob>,
    name: string,
    blob: File | Blob,
    metadata?: BlobMetadata
  ): Promise<Ref<Attachment> | undefined> {
    try {
      const _id: Ref<Attachment> = generateId()

      attachments.set(_id, {
        _id,
        _class: attachment.class.Attachment,
        collection: 'attachments',
        modifiedOn: 0,
        modifiedBy: '' as PersonId,
        space,
        attachedTo: objectId,
        attachedToClass: _class,
        name,
        file,
        type: blob.type,
        size: blob.size,
        lastModified: blob instanceof File ? blob.lastModified : Date.now(),
        metadata
      })
      newAttachments.add(_id)
      attachments = attachments
      saved = false
      saveDraft()
      dispatch('update', { message: content, attachments: attachments.size })
      return _id
    } catch (err: any) {
      void setPlatformStatus(unknownError(err))
    }
  }

  async function saveAttachment(doc: Attachment): Promise<boolean> {
    if (!(await resolveDraftAttachment(doc._id))) return false
    if (existingAttachments.includes(doc._id)) {
      originalAttachments.add(doc._id)
    } else {
      await writeClient.addCollection(attachment.class.Attachment, space, objectId, _class, 'attachments', doc, doc._id)
    }
    uploadContexts.delete(doc.file)
    newAttachments.delete(doc._id)
    return true
  }

  function toFiles(list: FileList | null | undefined): File[] {
    const files: File[] = []
    if (list == null) return files
    for (let index = 0; index < list.length; index++) {
      const file = list[index] ?? list.item(index)
      if (file != null) files.push(file)
    }
    return files
  }

  async function fileSelected(): Promise<void> {
    try {
      await loadFiles(toFiles(inputFile.files))
    } finally {
      inputFile.value = ''
    }
  }

  async function fileDrop(e: DragEvent): Promise<void> {
    const files = toFiles(e.dataTransfer?.files)
    if (files.length === 0) return
    e.preventDefault()
    e.stopPropagation()
    await loadFiles(files)
  }

  async function removeAttachment(attachment: Attachment): Promise<void> {
    if (inlineFiles.has(attachment.file)) return
    removedAttachments.add(attachment)
    attachments.delete(attachment._id)
    attachments = attachments
    saveDraft()
    dispatch('update', { message: content, attachments: attachments.size })
  }

  async function deleteAttachment(attachment: Attachment): Promise<boolean> {
    if (!(await resolveDraftAttachment(attachment._id))) return false
    await captureRemoval(attachment).remove()
    return true
  }

  function captureRemoval(doc: Attachment): AttachmentRemoval {
    const { _id, _class, space, attachedTo, attachedToClass, file } = doc
    const stored = originalAttachments.has(_id)
    const context = stored ? undefined : (uploadContexts.get(file) ?? getFileUploadContext())
    return {
      id: _id,
      remove: async () => {
        if (stored) {
          await writeClient.removeCollection(_class, space, _id, attachedTo, attachedToClass, 'attachments')
        } else {
          await deleteFile(file, context?.workspace, context?.token)
        }
        uploadContexts.delete(file)
      }
    }
  }

  function discardUnsavedEdit(): void {
    if (saved || shouldSaveDraft) return
    for (const id of new Set([...newAttachments, ...savedDuringEdit])) {
      const attachment = attachments.get(id)
      if (attachment !== undefined) void deleteAttachment(attachment).catch(reportAttachmentError)
    }
    for (const attachment of removedAttachments) {
      if (savedDuringEdit.has(attachment._id) || !originalAttachments.has(attachment._id)) {
        void deleteAttachment(attachment).catch(reportAttachmentError)
      }
    }
  }

  function reportAttachmentError(error: unknown): void {
    void setPlatformStatus(unknownError(error))
  }

  onDestroy(() => {
    disposed = true
    finishExistingAttachmentsQuery?.()
    if (!submitting) discardUnsavedEdit()
  })

  export function removeDraft(removeFiles: boolean): void {
    draftController.remove()
    if (removeFiles) {
      newAttachments.forEach((p) => {
        const attachment = attachments.get(p)
        if (attachment !== undefined) {
          void deleteUploadedFile(attachment.file).catch(reportAttachmentError)
        }
      })
    }
  }

  export function isEmptyDraft(): boolean {
    return visibleAttachments.length === 0 && isEmptyMarkup(content)
  }

  async function captureRemovedAttachments(): Promise<AttachmentRemoval[] | undefined> {
    const removals: AttachmentRemoval[] = []
    for (const doc of removedAttachments) {
      if (!(await resolveDraftAttachment(doc._id))) return undefined
      removals.push(captureRemoval(doc))
    }
    return removals
  }

  async function commitRemovedAttachments(
    removals: AttachmentRemoval[],
    workspace: ReturnType<typeof getCurrentWorkspaceUuid>
  ): Promise<boolean> {
    const key = docId !== undefined ? `${workspace}/${space}/${docId}` : undefined
    const queue: RemovalQueue = key === undefined ? localRemovals : (removalQueues.get(key) ?? new Map())
    if (key !== undefined && removals.length > 0) removalQueues.set(key, queue)
    for (const removal of removals) {
      if (!queue.has(removal.id)) queue.set(removal.id, removal)
    }
    removedAttachments.clear()

    const limiter = new RateLimiter(10)
    await Promise.all(
      Array.from(queue.values(), async (removal) => {
        if (removal.running === true) return
        removal.running = true
        try {
          await limiter.exec(async () => {
            if (getCurrentWorkspaceUuid() !== workspace) return
            await removal.remove()
            queue.delete(removal.id)
          })
        } catch (error) {
          reportAttachmentError(error)
        } finally {
          removal.running = false
        }
      })
    )
    if (key !== undefined && queue.size === 0 && removalQueues.get(key) === queue) removalQueues.delete(key)
    return queue.size === 0
  }

  function finishSaving(): void {
    newAttachments.clear()
    savedDuringEdit.clear()
    urlSet.clear()
    previewUrls.clear()
    previewRequests.clear()
    saved = true
    saveDraft()
  }

  async function persistAttachments(message: Markup): Promise<boolean> {
    if (saved) return true
    if (disposed) return false
    if (inlineImages) {
      reconcileInlineAttachments(message, attachments, removedAttachments, knownInlineFiles)
      attachments = attachments
    }
    // Save new attachments one by one in input order: the server assigns createdOn on arrival,
    // and attachments are displayed sorted by createdOn.
    for (const [id, attachment] of attachments) {
      if (inlineImages && disposed) return false
      if (newAttachments.has(id)) {
        try {
          if (!(await saveAttachment(attachment))) return false
          if (inlineImages) {
            originalAttachments.add(id)
            savedDuringEdit.add(id)
          }
        } catch (error) {
          reportAttachmentError(error)
          if (inlineImages) return false
        }
      }
    }

    if (inlineImages && disposed) return false
    return true
  }

  export async function createAttachments(message: Markup = content): Promise<boolean> {
    if (submitting) return false
    submitting = true
    try {
      if (!(await persistAttachments(message))) return false
      const removals = await captureRemovedAttachments()
      if (removals === undefined) return false
      const cleaned = await commitRemovedAttachments(removals, getCurrentWorkspaceUuid())
      if (inlineImages && disposed) return false
      finishSaving()
      return cleaned
    } catch (error) {
      reportAttachmentError(error)
      return false
    } finally {
      submitting = false
      if (disposed) discardUnsavedEdit()
    }
  }

  async function onMessage(event: CustomEvent<Markup>): Promise<void> {
    if (loading || submitting) return
    submitting = true
    try {
      if (!(await persistAttachments(event.detail)) || disposed) return
      const removals = await captureRemovedAttachments()
      if (removals === undefined || disposed) return
      // Counters track persisted attachments, including inline images.
      const workspace = getCurrentWorkspaceUuid()
      const data = { message: event.detail, attachments: attachments.size }
      if (confirmMessage !== undefined && !(await confirmMessage(data))) return
      finishSaving()
      const cleanup = commitRemovedAttachments(removals, workspace)
      if (!disposed) {
        dispatch('message', data)
        if (inlineImages) content = EmptyMarkup
      }
      await cleanup
    } catch (error) {
      reportAttachmentError(error)
    } finally {
      submitting = false
      if (disposed) discardUnsavedEdit()
    }
  }

  function updateLinkPreview(): void {
    const hrefs = Array.from(refContainer.getElementsByTagName('a'))
    const currentUrls = hrefs
      .filter((it) => it.target === '_blank' && isValidUrl(it.href) && it.rel !== '')
      .map((it) => it.href)
    const { added, removed } = diffLinkPreviewUrls(previewUrls.keys(), currentUrls)
    for (const url of removed) {
      const _id = previewUrls.get(url)
      previewUrls.delete(url)
      previewRequests.delete(url)
      urlSet.delete(getUrlKey(url))
      const doc = _id !== undefined ? attachments.get(_id) : undefined
      if (doc !== undefined) {
        void removeAttachment(doc)
      }
    }
    // Wait for saved source URLs before creating previews, avoiding legacy duplicates.
    if (previewRestores.size > 0) return
    const newUrls: Array<{ url: string, request: symbol }> = []
    for (const url of added) {
      const key = getUrlKey(url)
      if (urlSet.size >= maxLinkPreviewCount || urlSet.has(key)) {
        continue
      }
      urlSet.add(key)
      previewUrls.set(url, undefined)
      const request = Symbol(url)
      previewRequests.set(url, request)
      newUrls.push({ url, request })
    }
    if (newUrls.length > 0) {
      void loadLinks(newUrls)
    }
  }

  function onUpdate(event: CustomEvent): void {
    if (isLinkPreviewEnabled() && !loading) {
      previewTextKnown = true
      updateLinkPreview()
    }
    dispatch('update', { message: event.detail, attachments: attachments.size })
  }

  async function loadLinks(urls: Array<{ url: string, request: symbol }>): Promise<void> {
    loadingLinks = true
    for (const { url, request } of urls) {
      try {
        const meta = await fetchLinkPreviewDetails(url)
        if (previewRequests.get(url) !== request) {
          continue
        }
        if (canDisplayLinkPreview(meta)) {
          const uuid = generateFileId()
          const blob = new Blob([JSON.stringify(meta)])
          const file = new File([blob], uuid, { type: 'application/link-preview' })
          const metadata: LinkPreviewAttachmentMetadata = {
            title: meta.title,
            image: meta.image,
            description: meta.description,
            imageWidth: meta.imageWidth,
            imageHeight: meta.imageHeight,
            url
          }
          const _id = await createAttachment(file, metadata)
          const doc = _id !== undefined ? attachments.get(_id) : undefined
          if (doc === undefined) {
            continue
          }
          if (previewRequests.get(url) === request && previewUrls.get(url) === undefined) {
            previewUrls.set(url, _id)
          } else {
            // The url was removed from the text (or already got a preview) while this one was being created
            await removeAttachment(doc)
          }
        }
      } catch (err: any) {
        void setPlatformStatus(unknownError(err))
      }
    }
    loadingLinks = false
  }

  /**
   * Uploads files in parallel, but adds them to the input in the order they were selected,
   * so the attachment and inline image order does not depend on which upload finishes first.
   * With inline images enabled, images the browser can display are inserted into the text;
   * other files, including image types browsers cannot show (HEIC, TIFF, ...), stay attachments.
   */
  async function loadFiles(files: File[]): Promise<void> {
    if (files.length === 0 || loading || submitting) return
    const target = objectId
    const context = getFileUploadContext()
    const workspace = context.workspace
    fileUploads++
    try {
      const limiter = new RateLimiter(10)
      const uploads = files.map(async (file) => {
        try {
          return await limiter.exec(async () => await uploadFile(file, undefined, context))
        } catch (err: any) {
          void setPlatformStatus(unknownError(err))
          return undefined
        }
      })
      for (const [index, file] of files.entries()) {
        const uploaded = await uploads[index]
        if (uploaded === undefined) continue
        const inline = inlineImages && isInlineImageType(file.type)
        const width = inline ? await getImageWidth(file) : undefined
        if (disposed || loading || submitting || objectId !== target || getCurrentWorkspaceUuid() !== workspace) {
          await deleteFile(uploaded.uuid, workspace, context.token).catch(reportAttachmentError)
        } else {
          uploadContexts.set(uploaded.uuid, context)
          if (inline) {
            await insertInlineImage(uploaded.uuid, file, uploaded.metadata, width)
          } else {
            await _createAttachment(uploaded.uuid, file.name, file, uploaded.metadata)
          }
        }
      }
    } finally {
      fileUploads--
    }
  }

  function pasteAction(_: any, evt: ClipboardEvent): boolean {
    let target: HTMLElement | null = evt.target as HTMLElement
    let allowed = false

    const seen = new Set<HTMLElement>()
    while (target != null && !seen.has(target)) {
      seen.add(target)
      target = target.parentElement
      if (target === refContainer) {
        allowed = true
      }
    }
    if (!allowed) {
      return false
    }
    const files = toFiles(evt.clipboardData?.files)

    if (files.length > 0) {
      void loadFiles(files)
      return true
    }

    return false
  }

  async function onFileUploaded(
    { uuid, name, file, metadata }: FileUploadCallbackParams,
    context: FileUploadContext,
    targetObjectId: Ref<Doc>
  ): Promise<void> {
    try {
      if (
        disposed ||
        loading ||
        submitting ||
        objectId !== targetObjectId ||
        getCurrentWorkspaceUuid() !== context.workspace
      ) {
        await deleteFile(uuid, context.workspace, context.token).catch(reportAttachmentError)
        return
      }
      uploadContexts.set(uuid, context)
      await updateAttachments(objectId)
      await _createAttachment(uuid, name, file, metadata)
    } catch (err: any) {
      void setPlatformStatus(unknownError(err))
    }
  }

  async function uploadWith(uploader: UploadHandlerDefinition): Promise<void> {
    if (loading || submitting) return
    const context = getFileUploadContext()
    const attachmentObjectId = objectId
    const upload = await getResource(uploader.handler)
    const target = { objectId: docId ?? objectId, objectClass: docClass ?? _class }
    await upload({
      onFileUploaded: async (params) => await onFileUploaded(params, context, attachmentObjectId),
      target
    })
  }

  let uploadActionIndex = 1000
  const uploadHandlers = getUploadHandlers(client, { category: 'media' })
  const uploadActions: RefAction[] = uploadHandlers.map((handler) => ({
    order: handler.order ?? uploadActionIndex++,
    label: handler.label,
    icon: handler.icon,
    action: () => {
      void uploadWith(handler)
    }
  }))
</script>

<div class="flex-col no-print" bind:this={refContainer}>
  <input
    bind:this={inputFile}
    disabled={inputFile == null}
    multiple
    type="file"
    name="file"
    id="file"
    style="display: none"
    on:change={fileSelected}
  />
  <!-- Route file drops from the editor and the attachment header through the same upload flow. -->
  <!-- svelte-ignore a11y-no-static-element-interactions -->
  <div
    class="flex-col"
    on:dragover|preventDefault={() => {}}
    on:dragleave={() => {}}
    on:drop|capture={(event) => {
      if (inlineImages) void fileDrop(event)
    }}
    on:drop|preventDefault|stopPropagation={(event) => {
      if (!inlineImages) void fileDrop(event)
    }}
  >
    <ReferenceInput
      {focusIndex}
      bind:this={refInput}
      bind:content
      {iconSend}
      {labelSend}
      {showSend}
      {showActions}
      {focusable}
      autofocus={autofocus ? 'end' : false}
      loading={loading || submitting || fileUploads > 0 || loadingLinks}
      readonly={loading || submitting}
      {boundary}
      {docClass}
      objectSpace={space}
      {emojiAction}
      extraActions={[
        ...extraActions,
        {
          label: textEditor.string.Attach,
          icon: AttachIcon,
          disabled: loading || submitting,
          action: () => {
            dispatch('focus')
            inputFile.click()
          },
          order: 1001
        },
        ...uploadActions.map((action) => ({ ...action, disabled: loading || submitting }))
      ]}
      showHeader={visibleAttachments.length > 0 || fileUploads > 0}
      haveAttachment={visibleAttachments.length > 0}
      clearOnSubmit={!inlineImages}
      on:focus
      on:blur
      on:message={onMessage}
      on:update={onUpdate}
      onPaste={pasteAction}
      onKeyDown={(_, ev) => onKeyDown?.(ev) ?? false}
      {placeholder}
      kitOptions={{
        file: false,
        image: inlineImages,
        gif: true
      }}
    >
      <div slot="header">
        {#if visibleAttachments.length > 0 || fileUploads > 0}
          <div class="flex-row-center list scroll-divider-color">
            {#if fileUploads > 0}
              <div class="flex p-3">
                <Loading />
              </div>
            {/if}
            {#each visibleAttachments as attachment (attachment._id)}
              <div class="item flex">
                <AttachmentPresenter
                  value={attachment}
                  showPreview
                  removable={!loading && !submitting}
                  on:remove={() => {
                    if (!loading && !submitting) void removeAttachment(attachment)
                  }}
                />
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </ReferenceInput>
  </div>
</div>

<style lang="scss">
  .list {
    padding: 0.5rem;
    overflow-x: auto;
    overflow-y: hidden;

    .item + .item {
      padding-left: 1rem;
      border-left: 1px solid var(--theme-divider-color);
    }
  }
</style>
