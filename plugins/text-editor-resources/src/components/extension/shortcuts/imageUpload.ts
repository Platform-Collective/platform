//
// Copyright © 2023, 2024 Hardcore Engineering Inc.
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
import { type Blob, type Ref } from '@hcengineering/core'
import { setPlatformStatus, unknownError } from '@hcengineering/platform'
import { imageSizeToRatio, getImageSize } from '@hcengineering/presentation'
import { Extension } from '@tiptap/core'
import { type Slice } from '@tiptap/pm/model'
import { type EditorState, Plugin, PluginKey, type Transaction } from '@tiptap/pm/state'
import { dropPoint } from '@tiptap/pm/transform'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import {
  absolutePositionToRelativePosition,
  type ProsemirrorBinding,
  relativePositionToAbsolutePosition,
  ySyncPluginKey
} from 'y-prosemirror'
import {
  compareRelativePositions,
  createAbsolutePositionFromRelativePosition,
  createRelativePositionFromTypeIndex,
  type RelativePosition
} from 'yjs'

import { getChangedRange } from '../collaboration'
import { type FileAttachFunction } from '../types'

interface InlineImageAnchor {
  id: number
  position: number
  assoc: -1 | 1
}

interface CollaborativeAnchor {
  preferred: RelativePosition
  alternate: RelativePosition
}

interface InlineImageUpdate {
  add?: InlineImageAnchor[]
  finish?: number
}

interface PastedImage {
  from: number
  to: number
  source: string
  alt: string
}

const inlineImageKey = new PluginKey<InlineImageAnchor[]>('handle-image-paste')

function getBinding (state: EditorState): ProsemirrorBinding | undefined {
  const syncState = ySyncPluginKey.getState(state) as { binding: ProsemirrorBinding } | undefined
  return syncState?.binding
}

function resolveRemoteAnchor (binding: ProsemirrorBinding, anchor: CollaborativeAnchor): number | null {
  for (const relative of [anchor.preferred, anchor.alternate]) {
    try {
      const absolute = createAbsolutePositionFromRelativePosition(relative, binding.doc)
      if (absolute === null || absolute.type._item?.deleted === true) continue

      // Yjs may replace a span containing one neighbor when a peer makes several edits at once.
      // Prefer the other neighbor over the position at which the deleted span collapsed.
      const current = createRelativePositionFromTypeIndex(absolute.type, absolute.index, relative.assoc)
      if (compareRelativePositions(relative, current)) {
        return relativePositionToAbsolutePosition(binding.doc, binding.type, relative, binding.mapping)
      }
    } catch {
      // The collaboration binding can no longer resolve this neighbor if its container was removed.
    }
  }
  return null
}

function canInsertInline (tr: Transaction, position: number): boolean {
  if (position < 0 || position > tr.doc.content.size) return false
  const $position = tr.doc.resolve(position)
  const index = $position.index()
  return $position.parent.inlineContent && $position.parent.canReplaceWith(index, index, tr.doc.type.schema.nodes.image)
}

function readDataImage (attrs: Record<string, unknown>): string | undefined {
  return typeof attrs.src === 'string' && attrs.src.startsWith('data:image/') ? attrs.src : undefined
}

function containsDataImage (slice: Slice): boolean {
  let found = false
  slice.content.descendants((node) => {
    if (node.type.name === 'image' && readDataImage(node.attrs) !== undefined) found = true
    return !found
  })
  return found
}

/**
 * @public
 */
export interface ImageUploadExtensionOptions {
  attachFile?: FileAttachFunction
  getFileUrl: (fileId: Ref<Blob>) => string
}

/**
 * @public
 */
export const ImageUploadExtension = Extension.create<ImageUploadExtensionOptions>({
  name: 'image-upload',

  addOptions () {
    return {
      getFileUrl: () => ''
    }
  },

  addProseMirrorPlugins () {
    const attachFile = this.options.attachFile
    const getFileUrl = this.options.getFileUrl

    const relativeAnchors = new Map<number, CollaborativeAnchor>()
    let nextImageId = 0

    const rememberAnchors = (view: EditorView): void => {
      const binding = getBinding(view.state)
      if (binding === undefined) return

      relativeAnchors.clear()
      if (binding.type.length === 0) return
      for (const { id, position, assoc } of inlineImageKey.getState(view.state) ?? []) {
        try {
          const relative = absolutePositionToRelativePosition(position, binding.type, binding.mapping)
          const absolute = createAbsolutePositionFromRelativePosition(relative, binding.doc)
          if (absolute !== null) {
            relativeAnchors.set(id, {
              preferred: createRelativePositionFromTypeIndex(absolute.type, absolute.index, assoc),
              alternate: createRelativePositionFromTypeIndex(absolute.type, absolute.index, -assoc)
            })
          }
        } catch {
          // Keep the locally mapped position until the collaboration binding can resolve it.
        }
      }
    }

    const uploadInlineImage = async (view: EditorView, image: PastedImage, id: number): Promise<void> => {
      if (attachFile === undefined) return

      try {
        const response = await fetch(image.source)
        const blob = await response.blob()
        if (!blob.type.startsWith('image/')) return

        const file = new File([blob], getInlineImageName(blob.type, image.alt), { type: blob.type })
        const attached = await attachFile(file)
        if (attached === undefined) return

        const size = await getImageSize(file)
        if (view.isDestroyed) return
        const anchor = inlineImageKey.getState(view.state)?.find((item) => item.id === id)
        if (anchor === undefined) return

        const node = view.state.schema.nodes.image.create({
          'file-id': attached.file,
          'data-file-type': file.type,
          src: getFileUrl(attached.file),
          alt: image.alt || file.name,
          title: image.alt || file.name,
          width: imageSizeToRatio(size.width, size.pixelRatio)
        })
        view.dispatch(view.state.tr.insert(anchor.position, node).setMeta(inlineImageKey, { finish: id }))
      } catch (err) {
        void setPlatformStatus(unknownError(err))
      } finally {
        if (!view.isDestroyed && inlineImageKey.getState(view.state)?.some((item) => item.id === id) === true) {
          view.dispatch(view.state.tr.setMeta(inlineImageKey, { finish: id }))
        }
      }
    }

    const insertPastedImages = (view: EditorView, tr: Transaction): boolean => {
      const images = new Map<number, PastedImage>()
      // Inspect only the inserted part of the parsed slice. The data URLs never enter the editor state.
      for (const [index, map] of tr.mapping.maps.entries()) {
        const remaining = tr.mapping.slice(index + 1)
        map.forEach((_oldStart, _oldEnd, from, to) => {
          tr.doc.nodesBetween(remaining.map(from, 1), remaining.map(to, -1), (node, position) => {
            if (node.type.name !== 'image') return
            const source = readDataImage(node.attrs)
            if (source !== undefined) {
              images.set(position, {
                from: position,
                to: position + node.nodeSize,
                source,
                alt: typeof node.attrs.alt === 'string' ? node.attrs.alt : ''
              })
            }
          })
        })
      }
      const orderedImages = Array.from(images.values()).sort((a, b) => a.from - b.from)
      if (orderedImages.length === 0) return false

      const pasteStepCount = tr.steps.length
      for (const image of [...orderedImages].reverse()) {
        tr.delete(image.from, image.to)
      }
      const anchors = orderedImages.map(({ from }) => {
        const position = tr.mapping.slice(pasteStepCount).map(from)
        const $position = tr.doc.resolve(position)
        const assoc = $position.parentOffset === 0 && $position.parent.content.size > 0 ? 1 : -1
        return { id: ++nextImageId, position, assoc } satisfies InlineImageAnchor
      })
      view.dispatch(tr.setMeta(inlineImageKey, { add: anchors }).scrollIntoView())
      rememberAnchors(view)
      for (const [index, anchor] of anchors.entries()) {
        void uploadInlineImage(view, orderedImages[index], anchor.id)
      }
      return true
    }

    function handleDrop (
      view: EditorView,
      pos: { pos: number, inside: number } | null,
      dataTransfer: DataTransfer
    ): boolean {
      const uris = (dataTransfer.getData('text/uri-list') ?? '').split('\r\n').filter((it) => !it.startsWith('#'))
      let result = false
      for (const uri of uris) {
        if (uri !== '') {
          const url = new URL(uri)
          // TODO datalake support
          const _file = (url.searchParams.get('file') ?? '').split('/').join('')

          if (_file.trim().length === 0) {
            continue
          }

          const ctype = dataTransfer.getData('application/contentType')
          if (ctype.startsWith('image/')) {
            const node = view.state.schema.nodes.image.create({
              'file-id': _file,
              src: getFileUrl(_file as Ref<Blob>)
            })
            const transaction = view.state.tr.insert(pos?.pos ?? 0, node)
            view.dispatch(transaction)
            result = true
          }
        }
      }
      if (result) {
        return result
      }

      const files = dataTransfer?.files
      if (files !== undefined && attachFile !== undefined) {
        for (let i = 0; i < files.length; i++) {
          const file = files.item(i)
          if (file != null && file.type.startsWith('image/')) {
            result = true
            void handleImageUpload(file, view, pos, attachFile, getFileUrl)
          }
        }
      }
      return result
    }

    return [
      new Plugin<InlineImageAnchor[]>({
        key: inlineImageKey,
        state: {
          init: () => [],
          apply (tr, anchors, oldState) {
            const update = tr.getMeta(inlineImageKey) as InlineImageUpdate | undefined
            if (!tr.docChanged && update === undefined) return anchors
            const sync = tr.getMeta(ySyncPluginKey) as
              | { isChangeOrigin?: boolean, isUndoRedoOperation?: boolean }
              | undefined
            const binding = sync?.isChangeOrigin === true ? getBinding(oldState) : undefined
            const undone =
              sync?.isUndoRedoOperation === true &&
              (tr.doc.content.size !== oldState.doc.content.size || tr.doc.textContent !== oldState.doc.textContent)
                ? getChangedRange(tr.doc, oldState.doc)
                : null
            const finished = anchors.find(({ id }) => id === update?.finish)
            const mapped: InlineImageAnchor[] = []
            for (const anchor of anchors) {
              if (anchor.id === update?.finish) continue

              let position: number | null
              if (binding !== undefined) {
                // Yjs replaces the entire ProseMirror document for peer edits.
                if (undone !== null && anchor.position >= undone.from && anchor.position <= undone.to) continue
                const relative = relativeAnchors.get(anchor.id)
                position =
                  relative !== undefined
                    ? resolveRemoteAnchor(binding, relative)
                    : oldState.doc.textContent === ''
                      ? anchor.position
                      : null
              } else {
                // If adjacent images share an anchor, keep their original order as each upload completes.
                const assoc = anchor.position === finished?.position ? (anchor.id < finished.id ? -1 : 1) : anchor.assoc
                const result = tr.mapping.mapResult(anchor.position, assoc)
                if (result.deleted) continue
                position = result.pos
              }
              if (position !== null && canInsertInline(tr, position)) mapped.push({ ...anchor, position })
            }
            return mapped.concat(update?.add ?? [])
          }
        },
        view (view) {
          const binding = getBinding(view.state)
          // Capture after y-prosemirror has written local changes, regardless of editor plugin order.
          const capture = (): void => {
            rememberAnchors(view)
          }
          binding?.doc.on('afterTransaction', capture)
          return { destroy: () => binding?.doc.off('afterTransaction', capture) }
        },
        props: {
          decorations (state) {
            const anchors = inlineImageKey.getState(state) ?? []
            return DecorationSet.create(
              state.doc,
              anchors.map(({ id, position }) =>
                Decoration.widget(
                  position,
                  () => {
                    const label = document.createElement('span')
                    label.textContent = '[Uploading image …]'
                    return label
                  },
                  { key: String(id), side: id }
                )
              )
            )
          },
          handlePaste (view, event, slice) {
            if (attachFile !== undefined && containsDataImage(slice)) {
              if (
                insertPastedImages(
                  view,
                  view.state.tr.replaceSelection(slice).setMeta('paste', true).setMeta('uiEvent', 'paste')
                )
              ) {
                return true
              }
            }
            const dataTransfer = event.clipboardData
            if (dataTransfer !== null) {
              const res = handleDrop(view, { pos: view.state.selection.$from.pos, inside: 0 }, dataTransfer)
              if (res) {
                event.preventDefault()
                event.stopPropagation()
              }
              return res
            }
          },
          handleDrop (view, event, slice, moved) {
            if (moved) return false

            if (attachFile !== undefined && containsDataImage(slice)) {
              const location = view.posAtCoords({ left: event.x, top: event.y })
              if (location !== null) {
                const position = dropPoint(view.state.doc, location.pos, slice) ?? location.pos
                if (
                  insertPastedImages(
                    view,
                    view.state.tr.replaceRange(position, position, slice).setMeta('uiEvent', 'drop')
                  )
                ) {
                  return true
                }
              }
            }

            const dataTransfer = event.dataTransfer
            if (dataTransfer !== null) {
              const res = handleDrop(view, view.posAtCoords({ left: event.x, top: event.y }), dataTransfer)
              if (res) {
                event.preventDefault()
                event.stopPropagation()
              }
              return res
            }
          }
        }
      })
    ]
  }
})

function getInlineImageName (contentType: string, alt: string): string {
  if (alt.trim() !== '') return alt

  const extension =
    {
      'image/gif': 'gif',
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/svg+xml': 'svg',
      'image/webp': 'webp'
    }[contentType] ?? 'bin'

  return `image.${extension}`
}

async function handleImageUpload (
  file: File,
  view: EditorView,
  pos: { pos: number, inside: number } | null,
  attachFile: FileAttachFunction,
  getFileUrl: (fileId: Ref<Blob>) => string
): Promise<void> {
  const attached = await attachFile(file)

  if (attached === undefined) {
    return
  }

  if (!attached.type.includes('image')) {
    return
  }

  try {
    const url = getFileUrl(attached.file)
    const size = await getImageSize(file)
    const node = view.state.schema.nodes.image.create({
      'file-id': attached.file,
      'data-file-type': file.type,
      src: url,
      alt: file.name,
      title: file.name,
      width: imageSizeToRatio(size.width, size.pixelRatio)
    })

    const transaction = view.state.tr.insert(pos?.pos ?? 0, node)

    view.dispatch(transaction)
  } catch (e) {
    void setPlatformStatus(unknownError(e))
  }
}
