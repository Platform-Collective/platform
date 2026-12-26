/** @jest-environment jsdom */

// SPDX-License-Identifier: EPL-2.0

import { type Editor } from '@tiptap/core'
import { DOMParser as ProseMirrorDOMParser, Schema, Slice } from '@tiptap/pm/model'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import { type EditorProps, type EditorView } from '@tiptap/pm/view'

import { type FileAttachFunction } from '../../types'
import { ImageUploadExtension } from '../imageUpload'

let mockNextId = 0

jest.mock('@hcengineering/core', () => ({
  __esModule: true,
  generateId: () => `generated-id-${++mockNextId}`
}))

jest.mock('@hcengineering/platform', () => ({
  __esModule: true,
  setPlatformStatus: jest.fn(),
  unknownError: jest.fn()
}))

jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  getImageSize: jest.fn(),
  imageSizeToRatio: jest.fn()
}))

function getHandleDrop (): NonNullable<EditorProps['handleDrop']> {
  const extension = ImageUploadExtension.configure({ getFileUrl: () => '' })
  const addProseMirrorPlugins = extension.config.addProseMirrorPlugins

  if (addProseMirrorPlugins === undefined) {
    throw new Error('Image upload extension must provide ProseMirror plugins')
  }

  const plugin = addProseMirrorPlugins.call({
    name: extension.name,
    options: extension.options,
    storage: extension.storage,
    editor: {} as unknown as Editor,
    parent: undefined
  })[0]
  const handleDrop = plugin.props.handleDrop

  if (handleDrop === undefined) {
    throw new Error('Image upload plugin must provide a drop handler')
  }

  return handleDrop
}

describe('ImageUploadExtension handleDrop', () => {
  it('leaves a moved drag to ProseMirror', () => {
    const handleDrop = getHandleDrop()
    const getData = jest.fn(() => '')
    const dataTransfer = {
      files: { length: 0, item: () => null },
      getData
    } as unknown as DataTransfer
    const event = { dataTransfer } as unknown as DragEvent

    const handled = handleDrop({} as unknown as EditorView, event, Slice.empty, true)

    expect(handled).toBe(false)
    expect(getData).not.toHaveBeenCalled()
  })

  it('reads transfer data for an external drag', () => {
    const handleDrop = getHandleDrop()
    const getData = jest.fn(() => '')
    const dataTransfer = {
      files: { length: 0, item: () => null },
      getData
    } as unknown as DataTransfer
    const event = { dataTransfer, x: 0, y: 0 } as unknown as DragEvent
    const view = { posAtCoords: jest.fn(() => null) } as unknown as EditorView

    const handled = handleDrop(view, event, Slice.empty, false)

    expect(handled).toBe(false)
    expect(getData).toHaveBeenCalledWith('text/uri-list')
  })
})

describe('ImageUploadExtension pasted inline images', () => {
  it.each(['cancel', 'error'])('removes only the affected placeholder on %s', async (outcome) => {
    let finish: ((value: undefined) => void) | undefined
    let fail: ((reason: Error) => void) | undefined
    const pending = new Promise<undefined>((resolve, reject) => {
      finish = resolve
      fail = reject
    })
    const attachFile: FileAttachFunction = jest.fn().mockReturnValueOnce(pending).mockReturnValueOnce(new Promise(() => {}))
    const extension = ImageUploadExtension.configure({ attachFile, getFileUrl: () => '' })
    const addPlugins = extension.config.addProseMirrorPlugins
    if (addPlugins === undefined) throw new Error('Missing image upload plugin')
    const plugin = addPlugins.call({
      name: extension.name,
      options: extension.options,
      storage: extension.storage,
      editor: {} as unknown as Editor,
      parent: undefined
    })[0]
    const transform = plugin.props.transformPastedHTML
    if (transform === undefined) throw new Error('Missing paste transform')

    const schema = new Schema({
      nodes: {
        doc: { content: 'paragraph+' },
        paragraph: { content: 'text*', parseDOM: [{ tag: 'p' }], toDOM: () => ['p', 0] },
        text: {}
      },
      marks: { strong: { parseDOM: [{ tag: 'strong' }], toDOM: () => ['strong', 0] } }
    })
    let state = EditorState.create({ schema })
    const partialView = {
      get state () {
        return state
      },
      dispatch: (transaction: Transaction) => {
        state = state.apply(transaction)
      }
    }
    const view = partialView as EditorView
    const originalFetch = global.fetch
    global.fetch = jest.fn().mockResolvedValue({ blob: async () => new Blob(['image'], { type: 'image/png' }) })
    try {
      const html = transform.call(
        plugin,
        '<p><strong>Before</strong><img src="data:image/png;base64,AA==">between<img src="data:image/png;base64,AQ==">after</p>',
        view
      )
      const element = document.createElement('div')
      element.innerHTML = html
      state = EditorState.create({ schema, doc: ProseMirrorDOMParser.fromSchema(schema).parse(element) })
      await Promise.resolve()
      await Promise.resolve()
      expect(attachFile).toHaveBeenCalledTimes(2)
      const placeholders = state.doc.textContent.match(/\[Uploading image generated-id-\d+\]/g)
      expect(placeholders).toHaveLength(2)
      state = state.apply(state.tr.insertText('typed ', 1))
      if (outcome === 'cancel') finish?.(undefined)
      else fail?.(new Error('upload failed'))
      await Promise.resolve()
      await Promise.resolve()
      expect(state.doc.textContent).toBe(`typed Beforebetween${placeholders?.[1]}after`)
      let boldText = ''
      state.doc.descendants((node) => {
        if (node.isText && node.marks.some((mark) => mark.type.name === 'strong')) boldText += node.text ?? ''
      })
      expect(boldText).toContain('Before')
    } finally {
      global.fetch = originalFetch
    }
  })
})
