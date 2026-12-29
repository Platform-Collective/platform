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
  import { Attachment } from '@hcengineering/attachment'
  import {
    type Blob,
    BlobMetadata,
    Class,
    Doc,
    generateId,
    Markup,
    PersonId,
    Ref,
    Space,
    toIdMap,
    TxOperations
  } from '@hcengineering/core'
  import { IntlString, setPlatformStatus, unknownError } from '@hcengineering/platform'
  import {
    createQuery,
    DraftController,
    draftsStore,
    FileOrBlob,
    getClient,
    uploadFile
  } from '@hcengineering/presentation'
  import { EmptyMarkup } from '@hcengineering/text'
  import textEditor, { type RefAction } from '@hcengineering/text-editor'
  import { AttachIcon, EditorKitOptions, StyledTextBox } from '@hcengineering/text-editor-resources'
  import { ButtonSize } from '@hcengineering/ui'
  import { type FileUploadCallbackParams, uploadFiles } from '@hcengineering/uploader'
  import { createEventDispatcher, onDestroy, onMount } from 'svelte'
  import { get } from 'svelte/store'

  import { draftUploadOwners, type DraftUploadOwner } from '../draft-upload-owners'
  import attachment from '../plugin'
  import { prepareAttachmentTransaction } from '../attachmentTransactions'
  import { confirmAttachmentUpload } from '../utils'
  import AttachmentsGrid from './AttachmentsGrid.svelte'

  interface AttachmentUpload {
    keep: () => boolean
    merge: () => boolean
    skipComparison: AbortSignal
  }

  export let objectId: Ref<Doc> | undefined = undefined
  export let space: Ref<Space> | undefined = undefined
  export let _class: Ref<Class<Doc>> | undefined = undefined
  export let content: Markup = EmptyMarkup
  export let placeholder: IntlString | undefined = undefined
  export let alwaysEdit = false
  export let showButtons = false
  export let kind: 'normal' | 'emphasized' | 'indented' = 'normal'
  export let buttonSize: ButtonSize = 'medium'
  export let maxHeight: 'max' | 'card' | 'limited' | string = 'max'
  export let focusable: boolean = false
  export let refContainer: HTMLElement | undefined = undefined
  export let shouldSaveDraft: boolean = false
  export let useAttachmentPreview = false
  export let focusIndex: number | undefined = -1
  export let enableAttachments: boolean = true
  export let enableTodoList: boolean = false
  export let isScrollable = true
  export let kitOptions: Partial<EditorKitOptions> = {}
  export let fullWidth = false

  export let useDirectAttachDelete = false
  export let deferAttachmentCompletion = false
  export let boundary: HTMLElement | undefined = undefined

  let progress = false

  let draftKey = objectId != null ? `${objectId as string}_attachments` : undefined
  $: draftKey = objectId ? `${objectId}_attachments` : undefined

  // eslint-disable-next-line svelte/require-event-dispatcher-types -- Preserve the shared component's legacy event types.
  const dispatch = createEventDispatcher()

  export function focus(): void {
    refInput.focus()
  }
  export function isFocused(): boolean {
    return refInput.isFocused()
  }
  export function isEditable(): boolean {
    return refInput.isEditable()
  }
  export function setEditable(editable: boolean): void {
    refInput.setEditable(editable)
  }
  export function setContent(data: string): void {
    refInput.setContent(data)
  }
  export function handleAttach(): void {
    inputFile.click()
  }

  export function submit(): void {
    refInput.submit()
  }
  let refInput: StyledTextBox
  let extraActions: RefAction[] = []

  let inputFile: HTMLInputElement
  let saved = false

  const client = getClient()
  const owners = draftUploadOwners.get(client) ?? new Map<string, DraftUploadOwner>()
  draftUploadOwners.set(client, owners)
  let ownedDraft: string | undefined
  let draftOwner: DraftUploadOwner | undefined
  const query = createQuery()
  let attachments: Map<Ref<Attachment>, Attachment> = new Map<Ref<Attachment>, Attachment>()
  let originalAttachments: Set<Ref<Attachment>> = new Set<Ref<Attachment>>()
  const newAttachments: Set<Ref<Attachment>> = new Set<Ref<Attachment>>()
  const removedAttachments: Set<Attachment> = new Set<Attachment>()
  const submittedAttachments = new Set<Ref<Attachment>>()
  const lifetime = new AbortController()
  const uploading = new Map<File, number>()
  const pendingUploads = new Map<AbortController, Promise<unknown>>()
  let decisions = Promise.resolve()
  let destroyed = false
  let discardedDraft = false
  let savingAttachments: Promise<void[]> | undefined
  let deferredSubmission = false

  $: draftKey && updateAttachments(objectId, $draftsStore[draftKey])

  $: setDraftOwner(shouldSaveDraft ? draftKey : undefined)

  function removeUnusedOwner(key: string, entry: DraftUploadOwner): void {
    if (entry.pending.size === 0 && entry.owner === undefined && owners.get(key) === entry) owners.delete(key)
  }

  function acceptsDraftUploads(): boolean {
    return !destroyed && !discardedDraft && !deferredSubmission && savingAttachments === undefined
  }

  function setDraftOwner(key: string | undefined): void {
    if (ownedDraft === key) return
    if (ownedDraft !== undefined && draftOwner?.owner === acceptsDraftUploads) {
      draftOwner.owner = undefined
      removeUnusedOwner(ownedDraft, draftOwner)
    }
    ownedDraft = key
    draftOwner = undefined
    if (key !== undefined) {
      draftOwner = owners.get(key) ?? { pending: new Map() }
      draftOwner.owner = acceptsDraftUploads
      owners.set(key, draftOwner)
    }
  }

  function trackAttachmentUpload<T> (upload: (draft: AttachmentUpload) => Promise<T>): Promise<T> {
    const key = ownedDraft
    const owner = draftOwner
    const pending = owner?.pending ?? pendingUploads
    const comparison = new AbortController()
    const completion = upload({
      keep: () =>
        owner === undefined ||
        (key !== undefined &&
          owners.get(key) === owner &&
          (owner.owner === acceptsDraftUploads || owner.owner?.() !== false)),
      merge: () => owner !== undefined && owner.owner !== acceptsDraftUploads,
      skipComparison: comparison.signal
    }).finally(() => {
      pending.delete(comparison)
      if (key !== undefined && owner !== undefined) removeUnusedOwner(key, owner)
    })
    pending.set(comparison, completion)
    return completion
  }

  /** Skip outstanding duplicate checks and finish the selected uploads before taking a submission snapshot. */
  export async function finishPendingAttachments(): Promise<void> {
    const pending = draftOwner?.pending ?? pendingUploads
    while (pending.size > 0) {
      const uploads = Array.from(pending)
      for (const [comparison] of uploads) comparison.abort()
      await Promise.all(uploads.map(([, completion]) => completion))
    }
  }

  async function updateAttachments(
    objectId: Ref<Doc> | undefined,
    draftAttachments: Record<Ref<Attachment>, Attachment> | undefined
  ) {
    if (draftAttachments && shouldSaveDraft) {
      query.unsubscribe()
      attachments.clear()
      newAttachments.clear()
      Object.entries(draftAttachments).map((file) => {
        return attachments.set(file[0] as Ref<Attachment>, file[1])
      })
      for (const id of Object.keys(draftAttachments) as Array<Ref<Attachment>>) {
        if (!submittedAttachments.has(id)) newAttachments.add(id)
      }
      originalAttachments.clear()
      removedAttachments.clear()
      attachments = attachments
    } else if (objectId) {
      query.query(
        attachment.class.Attachment,
        {
          attachedTo: objectId
        },
        (res) => {
          originalAttachments = new Set(res.map((p) => p._id))
          attachments = toIdMap(res)
          dispatch('attach', { action: 'saved', value: attachments.size })
        }
      )
    }
  }

  async function saveDraft() {
    if (draftKey && shouldSaveDraft) {
      const draftAttachments = Object.fromEntries(attachments)
      DraftController.save(draftKey, draftAttachments)
    }
  }

  function confirmUpload(file: File, skipComparison: AbortSignal): Promise<boolean> {
    const decision = decisions.then(async () => {
      if (lifetime.signal.aborted) return false
      if (!skipComparison.aborted) {
        const signal = AbortSignal.any([lifetime.signal, skipComparison])
        const accepted = await confirmAttachmentUpload(file, attachments.values(), uploading.keys(), signal)
        if (!accepted && !skipComparison.aborted) return false
      }
      if (lifetime.signal.aborted) return false
      uploading.set(file, (uploading.get(file) ?? 0) + 1)
      return true
    })
    decisions = decision.then(
      () => {},
      () => {}
    )
    return decision
  }

  function releaseUpload(file: File): void {
    const count = uploading.get(file) ?? 0
    if (count > 1) uploading.set(file, count - 1)
    else uploading.delete(file)
  }

  function canKeepUpload(): () => boolean {
    const target = { objectId, _class, space }
    return () =>
      !discardedDraft &&
      (!destroyed || (shouldSaveDraft && !saved)) &&
      target.objectId === objectId &&
      target._class === _class &&
      target.space === space
  }

  function attachFile(file: File): Promise<{ file: Ref<Blob>, type: string } | undefined> {
    const canKeep = canKeepUpload()
    return trackAttachmentUpload(async (draft) => {
      try {
        if (!(await confirmUpload(file, draft.skipComparison))) return undefined
        try {
          if (!canKeep() || !draft.keep() || space === undefined || objectId === undefined || _class === undefined) {
            return undefined
          }
          let merged = false
          const result = await uploadFile(file, undefined, async ({ uuid, metadata }) => {
            await savingAttachments?.catch(() => {})
            if (!canKeep() || !draft.keep()) return false
            merged = draft.merge()
            createAttachment(uuid, file.name, file, metadata, merged)
            return true
          })
          return result === undefined || destroyed || merged ? undefined : { file: result.uuid, type: file.type }
        } finally {
          releaseUpload(file)
        }
      } catch (error) {
        await setPlatformStatus(unknownError(error))
      }
    })
  }

  function attachFiles(files: File[] | FileList): Promise<void> {
    const canKeep = canKeepUpload()
    return trackAttachmentUpload(async (draft) => {
      const accepted: File[] = []
      try {
        for (const file of Array.from(files)) {
          if (await confirmUpload(file, draft.skipComparison)) accepted.push(file)
        }
        if (accepted.length === 0 || !canKeep() || destroyed) return
        await uploadFiles(accepted, {
          confirmFileUploaded: async ({ uuid, name, file, metadata }: FileUploadCallbackParams, signal) => {
            await savingAttachments?.catch(() => {})
            if (
              signal.aborted ||
              !canKeep() ||
              !draft.keep() ||
              space === undefined ||
              objectId === undefined ||
              _class === undefined
            )
              return false
            createAttachment(uuid, name, file, metadata, draft.merge())
            return true
          }
        })
      } catch (error) {
        await setPlatformStatus(unknownError(error))
      } finally {
        for (const file of accepted) releaseUpload(file)
      }
    })
  }

  function createAttachment(
    uuid: Ref<Blob>,
    name: string,
    file: FileOrBlob,
    metadata: BlobMetadata | undefined,
    mergeDraft: boolean
  ): void {
    if (space === undefined || objectId === undefined || _class === undefined) return
    try {
      const _id: Ref<Attachment> = generateId()

      const doc: Attachment = {
        _id,
        _class: attachment.class.Attachment,
        collection: 'attachments',
        modifiedOn: 0,
        modifiedBy: '' as PersonId,
        space,
        attachedTo: objectId,
        attachedToClass: _class,
        name,
        file: uuid,
        type: file.type,
        size: file.size,
        lastModified: file instanceof File ? file.lastModified : Date.now(),
        metadata
      }
      if (mergeDraft && draftKey !== undefined) {
        const current = get(draftsStore)[draftKey] as Record<Ref<Attachment>, Attachment> | undefined
        DraftController.save(draftKey, { ...current, [_id]: doc })
        return
      }
      attachments.set(_id, doc)
      newAttachments.add(_id)
      attachments = attachments
      saved = false
      void saveDraft().catch((error: unknown) => setPlatformStatus(unknownError(error)))
      if (!destroyed) {
        dispatch('attach', { action: 'saved', value: attachments.size })
        dispatch('attached', _id)
      }
      if (useDirectAttachDelete) {
        void saveNewAttachment(_id).catch((error: unknown) => setPlatformStatus(unknownError(error)))
      }
    } catch (error) {
      void setPlatformStatus(unknownError(error))
    }
  }

  async function saveAttachment(
    doc: Attachment,
    objectId: Ref<Doc> | undefined,
    op?: TxOperations,
    deferCompletion = false
  ): Promise<void> {
    if (space === undefined || objectId === undefined || _class === undefined) return
    if (!deferCompletion) {
      newAttachments.delete(doc._id)
      submittedAttachments.add(doc._id)
    }
    await (op ?? client).addCollection(
      attachment.class.Attachment,
      space,
      objectId,
      _class,
      'attachments',
      doc,
      doc._id
    )
  }

  async function fileSelected(): Promise<void> {
    const input = inputFile
    const list = input.files
    if (list === null || list.length === 0) return
    progress = true
    try {
      await attachFiles(list)
    } finally {
      input.value = ''
      progress = false
    }
  }

  export async function fileDrop(e: DragEvent): Promise<void> {
    const list = e.dataTransfer?.files
    if (list === undefined || list.length === 0) return
    progress = true
    try {
      await attachFiles(list)
    } finally {
      progress = false
    }
  }

  async function removeAttachment(attachment: Attachment): Promise<void> {
    const provisional = newAttachments.has(attachment._id) && !originalAttachments.has(attachment._id)
    if (provisional) {
      newAttachments.delete(attachment._id)
    } else if (useDirectAttachDelete) {
      progressItems.push(attachment._id)
      progressItems = progressItems
      await deleteAttachment(attachment)
    }
    if (!provisional) removedAttachments.add(attachment)
    attachments.delete(attachment._id)
    attachments = attachments
    refInput.removeAttachment(attachment.file)
    saveDraft()
    dispatch('detached', attachment._id)

    progressItems = progressItems.filter((it) => it !== attachment._id)
  }

  async function deleteAttachment(attachment: Attachment): Promise<void> {
    removedAttachments.delete(attachment)
    if (originalAttachments.has(attachment._id)) {
      await client.removeCollection(
        attachment._class,
        attachment.space,
        attachment._id,
        attachment.attachedTo,
        attachment.attachedToClass,
        'attachments'
      )
      dispatch('detached', attachment._id)
    }
  }

  onDestroy(() => {
    destroyed = true
    setDraftOwner(undefined)
    lifetime.abort()
  })

  function discardDraftUploads(): void {
    discardedDraft = true
    if (ownedDraft !== undefined && owners.get(ownedDraft) === draftOwner) owners.delete(ownedDraft)
    lifetime.abort()
  }

  export function removeDraft(removeFiles: boolean): void {
    if (removeFiles || deferredSubmission) discardDraftUploads()
    if (draftKey !== undefined) DraftController.remove(draftKey)
  }

  export async function saveNewAttachment(_id: Ref<Attachment>): Promise<void> {
    const attachment = attachments.get(_id)
    if (attachment !== undefined) {
      await saveAttachment(attachment, objectId)
    }
  }

  export async function removeAttachmentById(_id: Ref<Attachment>): Promise<void> {
    const attachment = attachments.get(_id)
    if (attachment !== undefined) {
      await removeAttachment(attachment)
    }
  }

  /**
   * Queue a snapshot in an enclosing transaction without consuming the draft or uploaded refs.
   * Discard the transaction on preparation/commit failure; prepare again for a retry.
   * Call the returned finalizer exactly after a successful commit. Direct writes are incompatible.
   * Existing attachment removals join the transaction. Staged file IDs may be shared and are retained.
   */
  export async function prepareAttachments(
    op: TxOperations,
    _id: Ref<Doc> | undefined = objectId
  ): ReturnType<typeof prepareAttachmentTransaction> {
    if (useDirectAttachDelete || space === undefined || _id === undefined || _class === undefined) {
      throw new Error('Deferred attachments require a transaction and an attachment target')
    }
    await finishPendingAttachments()
    return await prepareAttachmentTransaction(
      op,
      attachment.class.Attachment,
      _id,
      _class,
      space,
      {
        attachments,
        newAttachments,
        removedAttachments,
        originalAttachments
      },
      {
        removeDraft: () => {
          discardDraftUploads()
          removeDraft(false)
        },
        saveDraft,
        setSaved: (value) => {
          for (const id of originalAttachments) submittedAttachments.add(id)
          saved = value
        },
        reportError: (error) => {
          void setPlatformStatus(unknownError(error))
        }
      }
    )
  }

  export async function createAttachments(_id: Ref<Doc> | undefined = objectId, op?: TxOperations): Promise<void> {
    if (!useDirectAttachDelete) await finishPendingAttachments()
    if (saved || savingAttachments !== undefined) return
    if (!deferAttachmentCompletion) {
      saved = true
      deferredSubmission = op !== undefined
    }
    const promises: Promise<void>[] = []
    newAttachments.forEach((p) => {
      const attachment = attachments.get(p)
      if (attachment !== undefined) {
        promises.push(saveAttachment(attachment, _id, op, deferAttachmentCompletion))
      }
    })
    removedAttachments.forEach((p) => {
      promises.push(deleteAttachment(p))
    })
    savingAttachments = Promise.all(promises)
    try {
      await savingAttachments
      if (!deferAttachmentCompletion && !deferredSubmission) removeDraft(false)
    } finally {
      savingAttachments = undefined
    }
  }

  /** Replace the staged files with independent copies for a new submission. */
  export function replaceDraftAttachments(files: Attachment[]): void {
    attachments = toIdMap(files)
    originalAttachments.clear()
    removedAttachments.clear()
    newAttachments.clear()
    for (const file of files) newAttachments.add(file._id)
    saved = false
    void saveDraft()
  }

  /** Release the draft after its attachment records are confirmed. */
  export function completeAttachments(): void {
    saved = true
    for (const id of newAttachments) submittedAttachments.add(id)
    newAttachments.clear()
    removedAttachments.clear()
    discardDraftUploads()
    removeDraft(false)
  }

  function isAllowedPaste(evt: ClipboardEvent) {
    let t: HTMLElement | null = evt.target as HTMLElement

    if (!refContainer) {
      return true
    }

    while (t != null) {
      t = t.parentElement
      if (t === refContainer) {
        return true
      }
    }

    return false
  }

  export async function pasteAction(evt: ClipboardEvent): Promise<void> {
    if (!isAllowedPaste(evt)) {
      return
    }

    const items = evt.clipboardData?.items ?? []
    const files: File[] = []
    for (const index in items) {
      const item = items[index]
      if (item.kind === 'file') {
        const blob = item.getAsFile()
        if (blob !== null) {
          files.push(blob)
        }
      }
    }

    if (files.length > 0) {
      await attachFiles(files)
    }
  }

  export function getAttachments(): Attachment[] {
    return Array.from(attachments.values())
  }

  let mounted = false
  onMount(() => {
    mounted = true
  })

  $: if (mounted) {
    dispatch('attachments', {
      size: attachments.size,
      values: attachments.size === 0 ? true : attachments
    })
  }

  $: if (enableAttachments) {
    extraActions = [
      {
        label: textEditor.string.Attach,
        icon: AttachIcon,
        action: handleAttach,
        order: 1001
      }
    ]
  } else {
    extraActions = []
  }

  let progressItems: Ref<Doc>[] = []
</script>

<input
  bind:this={inputFile}
  multiple
  type="file"
  name="file"
  id="file"
  style="display: none"
  disabled={inputFile == null}
  on:change={fileSelected}
/>

<!-- svelte-ignore a11y-no-static-element-interactions -->
<div
  class="flex-col clear-mins"
  class:w-full={fullWidth}
  on:paste={(ev) => pasteAction(ev)}
  on:dragover|preventDefault={() => {}}
  on:dragleave={() => {}}
  on:drop|preventDefault|stopPropagation={(ev) => {
    fileDrop(ev)
  }}
>
  <StyledTextBox
    {enableTodoList}
    {focusIndex}
    bind:this={refInput}
    bind:content
    {placeholder}
    {alwaysEdit}
    {showButtons}
    {buttonSize}
    {maxHeight}
    {focusable}
    {kind}
    {kitOptions}
    {isScrollable}
    {boundary}
    {extraActions}
    on:changeSize
    on:changeContent
    on:blur
    on:focus
    {attachFile}
  >
    <slot name="actions" slot="actions" />
  </StyledTextBox>
  {#if attachments.size > 0 && enableAttachments}
    <AttachmentsGrid
      attachments={Array.from(attachments.values())}
      {progress}
      {useAttachmentPreview}
      on:remove={async (evt) => {
        if (evt.detail !== undefined) {
          await removeAttachment(evt.detail)
        }
      }}
    />
  {/if}
</div>
