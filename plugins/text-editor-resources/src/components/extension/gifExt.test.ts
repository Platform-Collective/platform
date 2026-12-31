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
import type { Readable } from 'svelte/store'
import { GifExtension } from './gifExt'

const GIPHY_URL = 'https://media2.giphy.com/media/abc/giphy.gif?cid=xyz&rid=giphy.gif'

jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  default: { string: { ExternalGif: 'presentation:string:ExternalGif', LoadGif: 'presentation:string:LoadGif' } },
  getBlobRef: jest.fn(),
  getFileUrl: jest.fn((fileId: string) => `https://front.example/files?file=${fileId}`),
  // Real settings come from a live query; tests drive the store directly.
  gifSettings: {
    subscribe: (run: (value: { autoLoadExternal: boolean }) => void) => {
      run({ autoLoadExternal: false })
      return () => {}
    }
  }
}))
// The text package pulls in @tiptap/html, which is ESM-only and does not load under jest. The gif
// node itself only imports @tiptap/core, so load the real node to test the real schema.
jest.mock('@hcengineering/text', () => ({
  GifNode: jest.requireActual('../../../../../foundations/core/packages/text/src/nodes/gif').GifNode
}))
jest.mock('@hcengineering/platform', () => ({
  translate: async (id: string) => (id.endsWith('LoadGif') ? 'Load GIF' : 'GIF')
}))

function createEditor (
  editable: boolean,
  attrs: Record<string, unknown>,
  settings?: Readable<{ autoLoadExternal: boolean }>
): { editor: Editor, element: HTMLElement } {
  const element = document.createElement('div')
  document.body.appendChild(element)
  const editor = new Editor({
    element,
    editable,
    extensions: [
      StarterKit,
      GifExtension.configure({
        getBlobRef: async (file: string) => ({ src: `blob:${file}`, srcset: '' }),
        ...(settings !== undefined ? { settings } : {})
      })
    ],
    content: {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'gif', attrs }] }]
    }
  })
  return { editor, element }
}

// svelte/store is ESM and does not load under this jest config, so this is the part of a writable
// store the node view uses.
function writable (initial: { autoLoadExternal: boolean }): Readable<{ autoLoadExternal: boolean }> & {
  set: (value: { autoLoadExternal: boolean }) => void
} {
  let value = initial
  const subscribers = new Set<(v: { autoLoadExternal: boolean }) => void>()
  return {
    subscribe: (run) => {
      subscribers.add(run)
      run(value)
      return () => {
        subscribers.delete(run)
      }
    },
    set: (next) => {
      value = next
      subscribers.forEach((run) => {
        run(next)
      })
    }
  }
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

  it('becoming editable without an update event (setEditable(true, false)) also shows the GIF', async () => {
    const { editor, element } = createEditor(false, { src: GIPHY_URL })
    await flush()
    expect(element.querySelector('.text-editor-gif-placeholder')).not.toBeNull()

    editor.setEditable(true, false)
    await flush()

    expect(element.querySelector('img.text-editor-gif')?.getAttribute('src')).toBe(GIPHY_URL)
    expect(element.querySelector('.text-editor-gif-placeholder')).toBeNull()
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
  // rendering of the gif node is created first and then replaced. The editor extension's src
  // attribute renders the external URL as data-gif-src, never src. The shared gif node still renders
  // src, which keeps HTML export (email, bridges) unchanged. This test loads the real gif node.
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

describe('gif node view, automatic loading setting', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('loads a read-only external GIF without a click when the workspace turned automatic loading on', async () => {
    const settings = writable({ autoLoadExternal: true })
    const { element } = createEditor(false, { src: GIPHY_URL, alt: 'happy dance' }, settings)
    await flush()

    expect(element.querySelector('.text-editor-gif-placeholder')).toBeNull()
    const img = element.querySelector('img.text-editor-gif')
    expect(img?.getAttribute('src')).toBe(GIPHY_URL)
    expect(img?.getAttribute('referrerpolicy')).toBe('no-referrer')
  })

  it('keeps the placeholder while automatic loading is off, and loads when the setting turns on', async () => {
    const settings = writable({ autoLoadExternal: false })
    const { element } = createEditor(false, { src: GIPHY_URL, alt: 'happy dance' }, settings)
    await flush()

    expect(element.querySelector('.text-editor-gif-placeholder')).not.toBeNull()
    expect(element.innerHTML).not.toContain('giphy.com')

    settings.set({ autoLoadExternal: true })
    await flush()

    expect(element.querySelector('.text-editor-gif-placeholder')).toBeNull()
    expect(element.querySelector('img.text-editor-gif')?.getAttribute('src')).toBe(GIPHY_URL)
  })

  it('stops following the setting once the GIF is loaded or the view is destroyed', async () => {
    let subscribers = 0
    const settings: Readable<{ autoLoadExternal: boolean }> = {
      subscribe: (run) => {
        subscribers++
        run({ autoLoadExternal: false })
        return () => {
          subscribers--
        }
      }
    }
    const { editor, element } = createEditor(false, { src: GIPHY_URL, alt: 'happy dance' }, settings)
    await flush()
    expect(subscribers).toBe(1)

    element.querySelector<HTMLElement>('.text-editor-gif-placeholder')?.click()
    await flush()
    expect(subscribers).toBe(0)

    editor.destroy()
    expect(subscribers).toBe(0)
  })
})
