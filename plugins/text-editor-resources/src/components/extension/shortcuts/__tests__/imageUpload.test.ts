/** @jest-environment jsdom */

// SPDX-License-Identifier: EPL-2.0

import { type Editor } from '@tiptap/core'
import { getImageSize } from '@hcengineering/presentation'
import { history, redo, undo } from '@tiptap/pm/history'
import { Schema, Slice } from '@tiptap/pm/model'
import { EditorState, type Plugin } from '@tiptap/pm/state'
import { type EditorProps, EditorView } from '@tiptap/pm/view'
import { redoCommand, undoCommand, ySyncPlugin, yUndoPlugin } from 'y-prosemirror'
import { applyUpdate, Doc } from 'yjs'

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

function imageUploadPlugin (attachFile?: FileAttachFunction): Plugin {
  const extension = ImageUploadExtension.configure({ attachFile, getFileUrl: (id) => '/files/' + id })
  const addPlugins = extension.config.addProseMirrorPlugins
  if (addPlugins === undefined) throw new Error('Missing image upload plugin')
  return addPlugins.call({
    name: extension.name,
    options: extension.options,
    storage: extension.storage,
    editor: {} as unknown as Editor,
    parent: undefined
  })[0]
}

function getHandleDrop (): NonNullable<EditorProps['handleDrop']> {
  const plugin = imageUploadPlugin()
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

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: { content: 'inline*', parseDOM: [{ tag: 'p' }], toDOM: () => ['p', 0] },
    text: { group: 'inline' },
    image: {
      group: 'inline',
      inline: true,
      attrs: { src: {}, alt: { default: '' }, 'file-id': { default: null } },
      parseDOM: [{ tag: 'img[src]', getAttrs: (element) => ({ src: element.getAttribute('src') }) }],
      toDOM: (node) => ['img', { src: node.attrs.src }]
    }
  },
  marks: { strong: { parseDOM: [{ tag: 'strong' }], toDOM: () => ['strong', 0] } }
})

const image = '<img src="data:image/png;base64,AA==">'

function makeView (plugins: Plugin[]): EditorView {
  return new EditorView(document.createElement('div'), { state: EditorState.create({ schema, plugins }) })
}

function paste (view: EditorView, html: string): void {
  const event = Object.assign(new Event('paste'), {
    clipboardData: { types: ['text/html'], getData: () => '', files: { length: 0 } }
  })
  expect(view.pasteHTML(html, event as unknown as ClipboardEvent)).toBe(true)
}

type AttachedFile = NonNullable<Awaited<ReturnType<FileAttachFunction>>>

function pendingUpload (): {
  result: Promise<AttachedFile | undefined>
  complete: (outcome: 'cancel' | 'error' | AttachedFile) => void
} {
  let complete: (outcome: 'cancel' | 'error' | AttachedFile) => void = () => {}
  const result = new Promise<AttachedFile | undefined>((resolve, reject) => {
    complete = (outcome) => {
      if (outcome === 'error') reject(new Error('upload failed'))
      else resolve(outcome === 'cancel' ? undefined : outcome)
    }
  })
  return { result, complete }
}

async function settle (): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

const attached: AttachedFile = { type: 'image/png', file: 'attached' as AttachedFile['file'] }

describe('ImageUploadExtension pasted inline images', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({ blob: async () => new Blob(['image'], { type: 'image/png' }) })
    jest.mocked(getImageSize).mockResolvedValue({ width: 1, height: 1, pixelRatio: 1 })
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it.each(['cancel', 'error'] as const)('preserves edits and the other image on %s', async (outcome) => {
    const first = pendingUpload()
    const second = pendingUpload()
    const attachFile: FileAttachFunction = jest
      .fn()
      .mockReturnValueOnce(first.result)
      .mockReturnValueOnce(second.result)
    const view = makeView([imageUploadPlugin(attachFile), history()])
    try {
      paste(view, `<p><strong>Before</strong>${image}between${image}after</p>`)
      await settle()
      expect(attachFile).toHaveBeenCalledTimes(2)
      const position = 1 + 'Before'.length
      // In the old editor the label is editable text. In the fixed editor, type at its visual boundary.
      const offset = view.state.doc.textContent.includes('[Uploading image') ? 3 : 0
      view.dispatch(view.state.tr.insertText('typed ', position + offset, position + offset))
      view.dispatch(view.state.tr.addMark(position + 1, position + 2, schema.marks.strong.create()))
      first.complete(outcome)
      await settle()

      expect(view.dom.textContent?.match(/Uploading image/g)).toHaveLength(1)
      second.complete(attached)
      await settle()

      expect(view.state.doc.textContent).toBe('Beforetyped betweenafter')
      expect(view.dom.querySelector('strong')?.textContent).toContain('Before')
      expect(view.dom.querySelector('img')?.getAttribute('src')).toBe('/files/attached')
    } finally {
      view.destroy()
    }
  })

  it('keeps adjacent images in paste order when the second upload finishes first', async () => {
    const first = pendingUpload()
    const second = pendingUpload()
    const attachFile: FileAttachFunction = jest
      .fn()
      .mockReturnValueOnce(first.result)
      .mockReturnValueOnce(second.result)
    const view = makeView([imageUploadPlugin(attachFile), history()])
    try {
      paste(view, `<p>Before${image}${image}after</p>`)
      await settle()
      second.complete({ ...attached, file: 'second' as AttachedFile['file'] })
      await settle()
      first.complete({ ...attached, file: 'first' as AttachedFile['file'] })
      await settle()

      expect(Array.from(view.dom.querySelectorAll('img'), (img) => img.getAttribute('src'))).toEqual([
        '/files/first',
        '/files/second'
      ])
      expect(view.state.doc.textContent).toBe('Beforeafter')
    } finally {
      view.destroy()
    }
  })

  it('keeps ordinary text that matches a pending upload label', async () => {
    const pending = pendingUpload()
    const view = makeView([imageUploadPlugin(async () => await pending.result), history()])
    try {
      paste(view, `<p>Before${image}after</p>`)
      await settle()
      const label = view.dom.textContent?.match(/\[Uploading image[^\]]*\]/)?.[0]
      if (label === undefined) throw new Error('Pending upload label is missing')
      const foreign = schema.nodes.paragraph.create(null, schema.text(label))
      view.dispatch(view.state.tr.insert(view.state.doc.content.size, foreign))
      pending.complete('cancel')
      await settle()

      expect(view.state.doc.firstChild?.textContent).toBe('Beforeafter')
      expect(view.state.doc.lastChild?.textContent).toBe(label)
    } finally {
      view.destroy()
    }
  })

  it.each([false, true])('does not restore a pending image on undo/redo (collaborative: %s)', async (collaborative) => {
    const pending = pendingUpload()
    const ydoc = new Doc()
    const view = makeView([
      ...(collaborative ? [ySyncPlugin(ydoc.getXmlFragment('document')), yUndoPlugin()] : [history()]),
      imageUploadPlugin(async () => await pending.result)
    ])
    try {
      paste(view, `<p><strong>Before</strong>${image}after</p>`)
      await settle()
      expect((collaborative ? undoCommand : undo)(view.state, view.dispatch)).toBe(true)
      expect((collaborative ? redoCommand : redo)(view.state, view.dispatch)).toBe(true)

      pending.complete(attached)
      await settle()

      expect(view.state.doc.textContent).toBe('Beforeafter')
      expect(view.dom.querySelector('img')).toBeNull()
      expect(view.dom.textContent).toBe('Beforeafter')
    } finally {
      view.destroy()
      ydoc.destroy()
    }
  })

  it.each(['cancel', 'error', 'attach'] as const)('preserves another collaborator’s edits on %s', async (outcome) => {
    const pending = pendingUpload()
    const localDoc = new Doc()
    const peerDoc = new Doc()
    localDoc.on('update', (update: Uint8Array) => {
      applyUpdate(peerDoc, update, localDoc)
    })
    peerDoc.on('update', (update: Uint8Array) => {
      applyUpdate(localDoc, update, peerDoc)
    })
    const local = makeView([
      ySyncPlugin(localDoc.getXmlFragment('document')),
      imageUploadPlugin(async () => await pending.result)
    ])
    const peer = makeView([ySyncPlugin(peerDoc.getXmlFragment('document'))])
    try {
      paste(local, `<p><strong>Before</strong>${image}after</p>`)
      await settle()
      const position = 1 + 'Before'.length
      const offset = peer.state.doc.textContent.includes('[Uploading image') ? 3 : 0
      peer.dispatch(peer.state.tr.insertText('peer ', position + offset).insertText('start ', 1))
      peer.dispatch(peer.state.tr.addMark(position, position + 2, schema.marks.strong.create()))

      pending.complete(outcome === 'attach' ? attached : outcome)
      await settle()

      expect(local.state.doc.textContent).toBe('start Beforepeer after')
      expect(peer.state.doc.eq(local.state.doc)).toBe(true)
      expect(local.dom.textContent).toBe('start Beforepeer after')
      expect(local.dom.querySelector('img')?.getAttribute('src')).toBe(
        outcome === 'attach' ? '/files/attached' : undefined
      )
      if (outcome === 'attach') {
        // The peer's combined edit replaces the left neighbor in Yjs. The image stays next to the surviving text.
        expect(local.state.doc.nodeAt(1 + 'start Beforepeer '.length)?.type.name).toBe('image')
      }
    } finally {
      local.destroy()
      peer.destroy()
      localDoc.destroy()
      peerDoc.destroy()
    }
  })
})
