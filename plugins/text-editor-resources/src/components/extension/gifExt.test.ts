/** @jest-environment jsdom */
//
// Copyright © 2026 Hardcore Engineering Inc.
// Copyright © 2026 Exaviz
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

import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { GifExtension } from './gifExt'

const GIPHY_URL = 'https://media2.giphy.com/media/abc/giphy.gif?cid=xyz&rid=giphy.gif'

jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  default: { string: { ExternalGif: 'presentation:string:ExternalGif', LoadGif: 'presentation:string:LoadGif' } },
  getBlobRef: jest.fn()
}))
// The text package pulls in @tiptap/html, which is ESM-only and does not load under jest. Only the
// gif node schema is needed here.
jest.mock('@hcengineering/text', () => {
  const { Node } = jest.requireActual('@tiptap/core')
  return {
    GifNode: Node.create({
      name: 'gif',
      group: 'inline',
      inline: true,
      addAttributes () {
        return {
          'file-id': { default: null },
          src: {
            default: null,
            renderHTML: (attributes: Record<string, unknown>) =>
              attributes.src == null ? {} : { 'data-gif-src': attributes.src },
            parseHTML: (element: HTMLElement) => element.getAttribute('data-gif-src') ?? element.getAttribute('src')
          },
          width: { default: null },
          height: { default: null },
          alt: { default: null }
        }
      },
      renderHTML ({ HTMLAttributes }: { HTMLAttributes: Record<string, unknown> }) {
        return ['img', HTMLAttributes]
      }
    })
  }
})
jest.mock('@hcengineering/platform', () => ({
  translate: async (id: string) => (id.endsWith('LoadGif') ? 'Load GIF' : 'GIF')
}))

function createEditor (editable: boolean, attrs: Record<string, unknown>): { editor: Editor, element: HTMLElement } {
  const element = document.createElement('div')
  document.body.appendChild(element)
  const editor = new Editor({
    element,
    editable,
    extensions: [
      StarterKit,
      GifExtension.configure({ getBlobRef: async (file: string) => ({ src: `blob:${file}`, srcset: '' }) })
    ],
    content: {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'gif', attrs }] }]
    }
  })
  return { editor, element }
}

async function flush (): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('gif node view, external source', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('read-only (a sent message): shows a placeholder and does not put the GIPHY URL in the DOM until clicked', async () => {
    const { editor, element } = createEditor(false, { src: GIPHY_URL, alt: 'happy dance' })
    await flush()

    expect(element.querySelector('img.text-editor-gif')).toBeNull()
    expect(element.innerHTML).not.toContain('giphy.com')
    const placeholder = element.querySelector<HTMLElement>('.text-editor-gif-placeholder')
    expect(placeholder).not.toBeNull()
    expect(placeholder?.title).toBe('happy dance')
    expect(placeholder?.textContent).toContain('happy dance')
    expect(placeholder?.textContent).toContain('Load GIF')

    placeholder?.click()
    await flush()

    expect(element.querySelector('img.text-editor-gif')?.getAttribute('src')).toBe(GIPHY_URL)
    expect(element.querySelector('.text-editor-gif-placeholder')).toBeNull()
    expect(element.querySelector('img.text-editor-gif')?.getAttribute('referrerpolicy')).toBe('no-referrer')
    editor.destroy()
  })

  it('read-only: loads the GIF on keyboard activation', async () => {
    const { editor, element } = createEditor(false, { src: GIPHY_URL })
    await flush()
    const placeholder = element.querySelector<HTMLElement>('.text-editor-gif-placeholder')
    placeholder?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flush()
    expect(element.querySelector('img.text-editor-gif')?.getAttribute('src')).toBe(GIPHY_URL)
    editor.destroy()
  })

  it('a collaborative read-only editor that becomes editable (composer/edit) shows the GIF directly', async () => {
    const { editor, element } = createEditor(false, { src: GIPHY_URL })
    await flush()
    expect(element.querySelector('img.text-editor-gif')).toBeNull()

    editor.setEditable(true)
    await flush()

    expect(element.querySelector('img.text-editor-gif')?.getAttribute('src')).toBe(GIPHY_URL)
    editor.destroy()
  })

  it('editable (composer): renders the external GIF immediately, as before', async () => {
    const { editor, element } = createEditor(true, { src: GIPHY_URL })
    await flush()
    expect(element.querySelector('img.text-editor-gif')?.getAttribute('src')).toBe(GIPHY_URL)
    expect(element.querySelector('.text-editor-gif-placeholder')).toBeNull()
    expect(element.querySelector('img.text-editor-gif')?.getAttribute('referrerpolicy')).toBe('no-referrer')
    editor.destroy()
  })

  it('read-only: a library GIF (workspace blob) still loads without a click', async () => {
    const { editor, element } = createEditor(false, { 'file-id': 'blob-1' })
    await flush()
    expect(element.querySelector('img.text-editor-gif')?.getAttribute('src')).toBe('blob:blob-1')
    expect(element.querySelector('.text-editor-gif-placeholder')).toBeNull()
    editor.destroy()
  })
})

describe('gif node view, external source: no transient GIPHY request while the editor is created', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    jest.restoreAllMocks()
  })

  // TipTap builds the editor view from the schema before it registers node views, so the default
  // rendering of the gif node is created first and then replaced. The gif node therefore serializes
  // its external URL as data-gif-src (foundations/core/packages/text/src/nodes/gif.ts), never src.
  // This mock mirrors that schema; the real schema is covered in the text package tests.
  it('read-only: nothing assigns a GIPHY URL to any element before the node view takes over', () => {
    const hits: string[] = []
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const originalSetAttribute = Element.prototype.setAttribute
    jest.spyOn(Element.prototype, 'setAttribute').mockImplementation(function (
      this: Element,
      name: string,
      value: string
    ) {
      if (name.toLowerCase() === 'src' && String(value).includes('giphy.com')) hits.push(String(value))
      originalSetAttribute.call(this, name, value)
    })
    const descriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')
    if (descriptor?.set !== undefined) {
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const originalSet = descriptor.set
      jest.spyOn(HTMLImageElement.prototype, 'src', 'set').mockImplementation(function (
        this: HTMLImageElement,
        value: string
      ) {
        if (String(value).includes('giphy.com')) hits.push(String(value))
          originalSet.call(this, value)
      })
    }

    const { editor, element } = createEditor(false, { src: GIPHY_URL, alt: 'happy dance' })

    expect(hits).toEqual([])
    expect(element.querySelector('.text-editor-gif-placeholder')).not.toBeNull()
    editor.destroy()
  })
})
