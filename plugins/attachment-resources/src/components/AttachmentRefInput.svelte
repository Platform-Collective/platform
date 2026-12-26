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
    isCurrentDraftScope,
    ScopedDraftController,
    type DraftScope,
    fetchLinkPreviewDetails,
    getClient,
    getFileUrl,
    isLinkPreviewEnabled,
    uploadFile,
    LinkPreviewAttachmentMetadata,
    generateFileId
  } from '@hcengineering/presentation'
  import { EmptyMarkup, isEmptyMarkup } from '@hcengineering/text'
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
  export let draftScope: DraftScope | undefined = undefined
  export let attachments: IdMap<Attachment> = new Map()
  export let loading = false
  export let focusIndex: number = -1
  export let autofocus = false
  export function submit(): void {
    refInput.submit()
  }
  export function appendMarkup(markup: Markup): void {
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
  const dispatch = createEventDispatcher()

  const client = getClient()
  const query = createQuery()

  $: draftKey = `${objectId}_attachments`
  type AttachmentDraft = Record<Ref<Attachment>, Attachment>
  $: draftController =
    draftScope === undefined
      ? new DraftController<AttachmentDraft>(draftKey)
      : new ScopedDraftController<AttachmentDraft>(draftScope, draftKey)

  let destroyed = false

  function draftSessionActive(): boolean {
    return draftScope === undefined || (!destroyed && isCurrentDraftScope(draftScope))
  }

  let draftAttachments: AttachmentDraft | undefined = undefined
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

  let progress = false
  let loadingLinks = false

  let refContainer: HTMLElement

  const existingAttachmentsQuery = createQuery()
  let existingAttachments: Ref<Attachment>[] = []

  $: if (Array.from(attachments.keys()).length > 0) {
    existingAttachmentsQuery.query(
      attachment.class.Attachment,
      {
        space,
        attachedTo: objectId,
        attachedToClass: _class,
        _id: { $in: Array.from(attachments.keys()) }
      },
      (res) => {
        existingAttachments = res.map((p) => {
          if (p.type === 'application/link-preview' && typeof p.metadata?.url === 'string') {
            urlSet.add(getUrlKey(p.metadata.url))
          }
          return p._id
        })
      }
    )
  } else {
    existingAttachments = []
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
        !draftSessionActive() ||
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
      if (draftSessionActive() && objectId === sourceObjectId && previewRestores.get(doc._id) === request) {
        previewRestores.delete(doc._id)
        if (previewTextKnown) updateLinkPreview()
      }
    }
  }

  $: if (objectId) void updateAttachments(objectId, draftController)

  async function updateAttachments(objectId: Ref<Doc>, controller = draftController): Promise<void> {
    if (previewObjectId !== objectId) {
      previewObjectId = objectId
      previewRestores.clear()
      previewTextKnown = false
      previewUrls.clear()
      previewRequests.clear()
      urlSet.clear()
    }
    if (!draftSessionActive()) return
    draftAttachments = draftScope === undefined ? $draftsStore[`${objectId}_attachments`] : controller.get()
    if (draftAttachments && shouldSaveDraft) {
      attachments = new Map()
      newAttachments.clear()
      Object.entries(draftAttachments).map((file) => {
        return attachments.set(file[0] as Ref<Attachment>, file[1])
      })
      Object.entries(draftAttachments).map((file) => {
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
          if (!draftSessionActive() || previewObjectId !== objectId) return
          originalAttachments = new Set(res.map((p) => p._id))
          attachments = toIdMap(res)
          restoreLinkPreviewUrls(res)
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
    if (!draftSessionActive()) return
    try {
      const { uuid, metadata } = await uploadFile(file)
      return await _createAttachment(uuid, file.name, file, meta ?? metadata)
    } catch (err: any) {
      void setPlatformStatus(unknownError(err))
    }
  }

  async function _createAttachment(
    file: Ref<PlatformBlob>,
    name: string,
    blob: File | Blob,
    metadata?: BlobMetadata
  ): Promise<Ref<Attachment> | undefined> {
    if (!draftSessionActive()) return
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

  async function saveAttachment(doc: Attachment): Promise<void> {
    if (!existingAttachments.includes(doc._id)) {
      await client.addCollection(attachment.class.Attachment, space, objectId, _class, 'attachments', doc, doc._id)
      newAttachments.delete(doc._id)
    }
  }

  /**
   * Uploads files in parallel, but adds them to the input in the order they were selected,
   * so the attachment order does not depend on which upload finishes first.
   */
  async function createAttachmentsInOrder(list: FileList): Promise<void> {
    const files: File[] = []
    for (let index = 0; index < list.length; index++) {
      const file = list.item(index)
      if (file !== null) files.push(file)
    }
    const limiter = new RateLimiter(10)
    const uploads = files.map(async (file) => {
      try {
        return await limiter.exec(async () => (draftSessionActive() ? await uploadFile(file) : undefined))
      } catch (err: any) {
        void setPlatformStatus(unknownError(err))
        return undefined
      }
    })
    for (let index = 0; index < files.length; index++) {
      const uploaded = await uploads[index]
      if (uploaded !== undefined) {
        await _createAttachment(uploaded.uuid, files[index].name, files[index], uploaded.metadata)
      }
    }
  }

  async function fileSelected(): Promise<void> {
    progress = true
    await tick()
    const list = inputFile.files
    if (list === null || list.length === 0) {
      progress = false
      return
    }
    try {
      await createAttachmentsInOrder(list)
    } finally {
      inputFile.value = ''
      progress = false
    }
  }

  async function fileDrop(e: DragEvent): Promise<void> {
    const list = e.dataTransfer?.files
    if (list === undefined || list.length === 0) return
    progress = true
    try {
      await createAttachmentsInOrder(list)
    } finally {
      progress = false
    }
  }

  async function removeAttachment(attachment: Attachment): Promise<void> {
    removedAttachments.add(attachment)
    attachments.delete(attachment._id)
    attachments = attachments
    saveDraft()
    dispatch('update', { message: content, attachments: attachments.size })
  }

  async function deleteAttachment(attachment: Attachment): Promise<void> {
    if (attachment.type === 'application/link-preview') {
      urlSet.delete(getUrlKey(attachment.name))
    }
    if (originalAttachments.has(attachment._id)) {
      await client.removeCollection(
        attachment._class,
        attachment.space,
        attachment._id,
        attachment.attachedTo,
        attachment.attachedToClass,
        'attachments'
      )
    } else {
      await deleteFile(attachment.file)
    }
  }

  onDestroy(() => {
    const active = draftSessionActive()
    destroyed = true
    if (active && !saved && !shouldSaveDraft) {
      newAttachments.forEach((p) => {
        const attachment = attachments.get(p)
        if (attachment !== undefined) {
          void deleteAttachment(attachment)
        }
      })
    }
  })

  export function removeDraft(removeFiles: boolean): void {
    draftController.remove()
    if (removeFiles) {
      newAttachments.forEach((p) => {
        const attachment = attachments.get(p)
        if (attachment !== undefined) {
          void deleteFile(attachment.file)
        }
      })
    }
  }

  export function isEmptyDraft(): boolean {
    return attachments.size === 0 && isEmptyMarkup(content)
  }

  export async function createAttachments(): Promise<void> {
    if (!draftSessionActive() || saved) {
      return
    }
    saved = true
    // Save new attachments one by one in input order: the server assigns createdOn on arrival,
    // and attachments are displayed sorted by createdOn.
    for (const [id, attachment] of attachments) {
      if (!draftSessionActive()) return
      if (newAttachments.has(id)) {
        try {
          await saveAttachment(attachment)
        } catch (err: any) {
          void setPlatformStatus(unknownError(err))
        }
      }
    }
    const limiter = new RateLimiter(10)
    removedAttachments.forEach((p) => {
      void limiter.add(async () => {
        if (draftSessionActive()) await deleteAttachment(p)
      })
    })
    await limiter.waitProcessing()
    newAttachments.clear()
    urlSet.clear()
    previewUrls.clear()
    previewRequests.clear()
    removedAttachments.clear()
    saveDraft()
  }

  async function onMessage(event: CustomEvent): Promise<void> {
    loading = true
    await createAttachments()
    loading = false
    if (draftSessionActive()) dispatch('message', { message: event.detail, attachments: attachments.size })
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
    if (!draftSessionActive()) return
    if (isLinkPreviewEnabled() && !loading) {
      previewTextKnown = true
      updateLinkPreview()
    }
    dispatch('update', { message: event.detail, attachments: attachments.size })
  }

  async function loadLinks(urls: Array<{ url: string, request: symbol }>): Promise<void> {
    loadingLinks = true
    for (const { url, request } of urls) {
      if (!draftSessionActive()) break
      try {
        const meta = await fetchLinkPreviewDetails(url)
        if (!draftSessionActive() || previewRequests.get(url) !== request) {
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

  async function loadFiles(evt: ClipboardEvent): Promise<void> {
    progress = true
    const files = (evt.clipboardData?.files ?? []) as File[]

    for (const file of files) {
      await createAttachment(file)
    }

    progress = false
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
    const hasFiles = Array.from(evt.clipboardData?.items ?? []).some((i) => i.kind === 'file')

    if (hasFiles) {
      void loadFiles(evt)
      return true
    }

    return false
  }

  async function onFileUploaded({ uuid, name, file, metadata }: FileUploadCallbackParams): Promise<void> {
    try {
      await updateAttachments(objectId)
      await _createAttachment(uuid, name, file, metadata)
    } catch (err: any) {
      void setPlatformStatus(unknownError(err))
    }
  }

  async function uploadWith(uploader: UploadHandlerDefinition): Promise<void> {
    const upload = await getResource(uploader.handler)
    if (!draftSessionActive()) return
    const target = { objectId: docId ?? objectId, objectClass: docClass ?? _class }
    await upload({ onFileUploaded, target })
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
  <!-- svelte-ignore a11y-no-static-element-interactions -->
  <div
    class="flex-col"
    on:dragover|preventDefault={() => {}}
    on:dragleave={() => {}}
    on:drop|preventDefault|stopPropagation={fileDrop}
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
      loading={loading || progress || loadingLinks}
      {boundary}
      {docClass}
      objectSpace={space}
      {emojiAction}
      extraActions={[
        ...extraActions,
        {
          label: textEditor.string.Attach,
          icon: AttachIcon,
          action: () => {
            dispatch('focus')
            inputFile.click()
          },
          order: 1001
        },
        ...uploadActions
      ]}
      showHeader={attachments.size > 0 || progress}
      haveAttachment={attachments.size > 0}
      on:focus
      on:blur
      on:message={onMessage}
      on:update={onUpdate}
      onPaste={pasteAction}
      onKeyDown={(_, ev) => onKeyDown?.(ev) ?? false}
      {placeholder}
      kitOptions={{
        file: false,
        image: false,
        gif: true
      }}
    >
      <div slot="header">
        {#if attachments.size > 0 || progress}
          <div class="flex-row-center list scroll-divider-color">
            {#if progress}
              <div class="flex p-3">
                <Loading />
              </div>
            {/if}
            {#each Array.from(attachments.values()) as attachment}
              <div class="item flex">
                <AttachmentPresenter
                  value={attachment}
                  showPreview
                  removable
                  on:remove={(result) => {
                    if (result !== undefined) void removeAttachment(attachment)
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
