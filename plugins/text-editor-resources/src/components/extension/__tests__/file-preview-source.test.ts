// SPDX-License-Identifier: EPL-2.0

import { type Editor } from '@tiptap/core'
import { type Plugin } from '@tiptap/pm/state'

import { FileExtension } from '../fileExt'
import { ImageExtension, downloadImage, expandImage, openImage } from '../imageExt'

const showPopup = jest.fn()
const getToolbarCursor = jest.fn()
// Simplified storage URL helper.
const simpleFileUrl = (file: string): string =>
  file.includes('://') ? file : `https://storage.example/${encodeURIComponent(file)}`
let mockFileUrl: (file: string, name?: string) => string = simpleFileUrl

jest.mock('@hcengineering/text', () => ({
  ImageNode: jest.requireActual('../../../../../../foundations/core/packages/text/src/nodes/image').ImageNode,
  FileNode: jest.requireActual('../../../../../../foundations/core/packages/text/src/nodes/file').FileNode,
  ...jest.requireActual('../../../../../../foundations/core/packages/text-core/src/markup/utils')
}))
jest.mock('@hcengineering/presentation', () => ({
  FilePreviewPopup: {},
  getFileUrl: (file: string, name?: string) => mockFileUrl(file, name),
  getBlobRef: jest.fn(),
  getPlatformFileId: (src: string) =>
    src.startsWith('platform://platform/files/workspace/?')
      ? (new URL(src).searchParams.get('file') ?? undefined)
      : undefined
}))
jest.mock('@hcengineering/text-editor', () => ({}))
jest.mock('@hcengineering/ui', () => ({
  showPopup: (...args: unknown[]) => showPopup(...args),
  humanReadableFileSize: jest.fn()
}))
jest.mock('../toolbar/toolbar', () => ({
  CursorSource: {},
  registerToolbarProvider: jest.fn(),
  setLoadingState: jest.fn(),
  getToolbarCursor: (...args: unknown[]) => getToolbarCursor(...args)
}))

type ClickHandler = (view: unknown, pos: number, node: unknown, nodePos: number, event: unknown) => unknown

interface Extension {
  name: string
  options: unknown
  storage: unknown
  config: { addProseMirrorPlugins?: (this: unknown) => Plugin[] }
}

function doubleClick (extension: Extension): ClickHandler {
  const plugins = extension.config.addProseMirrorPlugins?.call({
    name: extension.name,
    options: extension.options,
    storage: extension.storage,
    editor: {},
    type: {},
    parent: undefined
  })
  const props = plugins?.[0].props as { handleDoubleClickOn: ClickHandler }
  return props.handleDoubleClickOn
}

function node (extension: Extension, attrs: Record<string, unknown>): unknown {
  return { type: { name: extension.name }, attrs }
}

const OTHER_ADDRESSES: Array<Record<string, unknown>> = [
  { 'file-id': null, src: 'https://other.example/image.png', 'data-file-type': 'application/octet-stream' },
  { 'file-id': 'https://other.example/image.png', 'data-file-type': 'application/octet-stream' },
  { 'file-id': '//other.example/image.png', 'data-file-type': 'application/octet-stream' },
  { 'file-id': '/files/other/image.png', 'data-file-type': 'application/octet-stream' },
  { 'file-id': '../other/image.png', 'data-file-type': 'application/octet-stream' },
  { 'file-id': 'javascript:x', 'data-file-type': 'application/octet-stream' },
  {
    'file-id': null,
    src: 'platform://platform/files/workspace/?file=https%3A%2F%2Fother.example%2Fimage.png',
    'data-file-type': 'application/octet-stream'
  }
]

describe('image previews from the editor', () => {
  const image = ImageExtension as unknown as Extension

  beforeEach(() => {
    showPopup.mockReset()
    // The Open action waits until the popup closes.
    showPopup.mockImplementation((_c, _p, _a, onClose?: () => void) => onClose?.())
    getToolbarCursor.mockReset()
  })

  it.each(OTHER_ADDRESSES)('double click keeps %o a plain image', (attrs) => {
    doubleClick(image)({}, 0, node(image, attrs), 0, {})
    expect(showPopup).not.toHaveBeenCalled()
  })

  it.each(OTHER_ADDRESSES)('the Open action keeps %o a plain image', async (attrs) => {
    getToolbarCursor.mockReturnValue({ tag: 'image', nodes: [{ node: node(image, attrs) }] })
    await openImage({ state: {} } as unknown as Editor)
    expect(showPopup).not.toHaveBeenCalled()
  })

  it('opens a stored image as an image whatever type the markup names', async () => {
    const stored = node(image, { 'file-id': 'stored-blob', 'data-file-type': 'application/octet-stream', alt: 'a.png' })
    getToolbarCursor.mockReturnValue({ tag: 'image', nodes: [{ node: stored }] })

    doubleClick(image)({}, 0, stored, 0, {})
    await openImage({ state: {} } as unknown as Editor)

    expect(showPopup).toHaveBeenCalledTimes(2)
    for (const call of showPopup.mock.calls) {
      expect(call[1]).toEqual(expect.objectContaining({ file: 'stored-blob', contentType: 'image/*' }))
    }
  })

  it('opens a stored image from a workspace file address', () => {
    const stored = node(image, { 'file-id': null, src: 'platform://platform/files/workspace/?file=folder%2Fa.png' })
    doubleClick(image)({}, 0, stored, 0, {})
    expect(showPopup.mock.calls[0][1]).toEqual(
      expect.objectContaining({ file: 'folder/a.png', contentType: 'image/*' })
    )
  })

  it('keeps an image type named by the markup', () => {
    doubleClick(image)({}, 0, node(image, { 'file-id': 'stored-blob', 'data-file-type': 'IMAGE/PNG' }), 0, {})
    expect(showPopup.mock.calls[0][1]).toEqual(expect.objectContaining({ contentType: 'image/png' }))
  })
})

describe('file previews from the editor', () => {
  const file = FileExtension as unknown as Extension

  beforeEach(() => {
    showPopup.mockReset()
  })

  it.each([
    '',
    'https://other.example/file.bin',
    '//other.example/file.bin',
    '/files/other/file.bin',
    '../file.bin',
    'blob:https://other.example/file'
  ])('double click does not preview the address %p', (fileId) => {
    doubleClick(file)({}, 0, node(file, { 'file-id': fileId, 'data-file-type': 'application/octet-stream' }), 0, {})
    expect(showPopup).not.toHaveBeenCalled()
  })

  it('previews a stored workspace file', () => {
    doubleClick(file)(
      {},
      0,
      node(file, { 'file-id': 'stored-blob', 'data-file-type': 'application/octet-stream', 'data-file-name': 'a.bin' }),
      0,
      {}
    )
    expect(showPopup).toHaveBeenCalledTimes(1)
    expect(showPopup.mock.calls[0][1]).toEqual(
      expect.objectContaining({ file: 'stored-blob', name: 'a.bin', contentType: 'application/octet-stream' })
    )
  })
})

describe('file links in the editor', () => {
  type RenderHTML = (this: unknown, props: { node: unknown, HTMLAttributes: Record<string, unknown> }) => unknown
  const file = FileExtension as unknown as Extension & { config: { renderHTML: RenderHTML } }
  const originalDocument = (globalThis as Record<string, unknown>).document

  beforeEach(() => {
    ;(globalThis as Record<string, unknown>).document = {
      createElement: () => ({ classList: { add: jest.fn() }, innerHTML: '' })
    }
  })

  afterEach(() => {
    ;(globalThis as Record<string, unknown>).document = originalDocument
    mockFileUrl = simpleFileUrl
  })

  const useFrontStorage = (): void => {
    const front = '../../../../../../foundations/core/packages/storage-client/src/client/front'
    const { FrontStorage } = jest.requireActual(front)
    const storage = new FrontStorage('https://front.example/files')
    mockFileUrl = (file, name) => storage.getFileUrl('ws', file, name)
  }

  const linkOf = (fileId: unknown, fileName: unknown = 'a.bin'): Record<string, unknown> => {
    const attrs = { 'file-id': fileId, 'data-file-name': fileName, 'data-file-type': 'application/octet-stream' }
    const spec = file.config.renderHTML.call({ name: file.name }, { node: {}, HTMLAttributes: attrs }) as unknown[]
    const container = spec[2] as unknown[]
    return (container[3] as unknown[])[1] as Record<string, unknown>
  }

  it.each([
    null,
    '',
    'mailto:x@example.com',
    'ftp://files.example/a.bin',
    '//other.example/file.bin',
    '/files/other/file.bin',
    '../file.bin',
    'a/%2e%2e/x',
    'x\ud83d',
    '\ude00x'
  ])('renders %p as plain text', (fileId) => {
    expect(linkOf(fileId)).toEqual({ class: 'file-name' })
  })

  it('links a stored workspace file through the storage reader', () => {
    expect(linkOf('stored-blob')).toEqual(
      expect.objectContaining({
        href: 'https://storage.example/stored-blob',
        download: 'a.bin',
        target: '_blank',
        rel: 'noopener noreferrer'
      })
    )
  })

  it('links a workspace file address through the storage reader', () => {
    expect(linkOf('platform://platform/files/workspace/?file=folder%2Fa.bin')).toEqual(
      expect.objectContaining({ href: 'https://storage.example/folder%2Fa.bin', rel: 'noopener noreferrer' })
    )
  })

  it.each(['.', '..', '', ' ', ' .. '])('keeps the link inside the workspace for the file name %p', (fileName) => {
    useFrontStorage()

    const href = linkOf('stored-blob', fileName).href as string
    expect(new URL(href).pathname).toBe('/files/ws/file')
    expect(new URL(href).searchParams.get('file')).toBe('stored-blob')
  })

  it('keeps an ordinary file name in the link', () => {
    useFrontStorage()

    expect(new URL(linkOf('stored-blob', 'a b.bin').href as string).pathname).toBe('/files/ws/a%20b.bin')
  })

  it('renders plain text when the file name cannot be encoded', () => {
    mockFileUrl = (file, name) => `https://storage.example/${encodeURIComponent(name ?? file)}`
    expect(linkOf('stored-blob', 'a\ud83d.bin')).toEqual({ class: 'file-name' })
  })

  it('links a file with a non-BMP character in its key', () => {
    expect(linkOf('folder/\ud83d\ude00.bin').href).toBe('https://storage.example/folder%2F%F0%9F%98%80.bin')
  })

  it('links a web address in a separate window', () => {
    expect(linkOf('https://files.example/a.bin')).toEqual(
      expect.objectContaining({ href: 'https://files.example/a.bin', target: '_blank', rel: 'noopener noreferrer' })
    )
  })
})

describe('open original and download from the editor', () => {
  const image = ImageExtension as unknown as Extension
  const open = jest.fn()
  const click = jest.fn()
  let link: Record<string, unknown> = {}
  const originalWindow = (globalThis as Record<string, unknown>).window
  const originalDocument = (globalThis as Record<string, unknown>).document

  beforeEach(() => {
    open.mockReset()
    click.mockReset()
    link = { style: {}, click }
    ;(globalThis as Record<string, unknown>).window = { open }
    ;(globalThis as Record<string, unknown>).document = { createElement: () => link }
  })

  afterEach(() => {
    ;(globalThis as Record<string, unknown>).window = originalWindow
    ;(globalThis as Record<string, unknown>).document = originalDocument
  })

  const select = (attrs: Record<string, unknown>): Editor => {
    getToolbarCursor.mockReturnValue({ tag: 'image', nodes: [{ node: node(image, attrs) }] })
    return { state: {} } as unknown as Editor
  }

  it.each([
    { 'file-id': null, src: 'javascript://x' },
    { 'file-id': 'javascript://x', src: null },
    { 'file-id': null, src: 'data:,x' },
    { 'file-id': null, src: 'blob:https://other.example/x' },
    { 'file-id': null, src: ' javascript:x' }
  ])('does not open or download %o', async (attrs) => {
    await expandImage(select(attrs))
    await downloadImage(select(attrs))
    expect(open).not.toHaveBeenCalled()
    expect(click).not.toHaveBeenCalled()
  })

  it('opens a web image in a separate window', async () => {
    await expandImage(select({ 'file-id': null, src: 'https://images.example/a.png' }))
    expect(open).toHaveBeenCalledWith('https://images.example/a.png', '_blank', 'noopener,noreferrer')
  })

  it('opens and downloads a stored workspace file through the storage reader', async () => {
    await expandImage(select({ 'file-id': 'stored-blob', src: null }))
    expect(open).toHaveBeenCalledWith('https://storage.example/stored-blob', '_blank', 'noopener,noreferrer')
    await downloadImage(select({ 'file-id': 'stored-blob', src: null, alt: 'a.png' }))
    expect(click).toHaveBeenCalledTimes(1)
    expect(link.href).toBe('https://storage.example/stored-blob')
    expect(link.rel).toBe('noopener noreferrer')
  })
})
