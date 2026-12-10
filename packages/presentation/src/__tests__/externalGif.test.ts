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

import { tick } from 'svelte'
import { writable } from 'svelte/store'
import ExternalGif from '../components/markup/ExternalGif.svelte'
import NodeContent from '../components/markup/NodeContent.svelte'
import LiteNodeContent from '../components/markup/lite/LiteNodeContent.svelte'

// The text package pulls in @tiptap/html, which is ESM-only and does not load under jest. The gif
// node type is the only thing the components need from it here.
jest.mock('@hcengineering/text', () => ({
  MarkupNodeType: { gif: 'gif' },
  MarkupMarkType: {},
  isFileId: (value: unknown) => typeof value === 'string' && value !== ''
}))
const MarkupNodeType = { gif: 'gif' }
type MarkupNode = any

const GIPHY_URL = 'https://media2.giphy.com/media/abc/giphy.gif?cid=xyz&rid=giphy.gif'

jest.mock('@hcengineering/ui', () => ({
  Label: jest.requireActual('./mocks/LabelMock.svelte').default,
  Icon: jest.requireActual('./mocks/LabelMock.svelte').default,
  Spinner: jest.requireActual('./mocks/SpinnerMock.svelte').default
}))

// The workspace GIF settings come from a live query. Tests drive the store directly; click-to-load
// is the default.
const mockSettingsStore = writable({ enabled: true, autoLoadExternal: false })
jest.mock('../gifSettings', () => ({
  gifSettings: { subscribe: (run: any) => mockSettingsStore.subscribe(run) }
}))

// A library gif is served from the workspace blob store; this stands in for that lookup.
jest.mock('../preview', () => ({
  getBlobRef: async () => ({ src: 'blob:workspace-library-gif', srcset: '' })
}))

// The sibling renderers pull in the whole presentation package graph (theme, drafts, ui), which
// does not load under jest, and the gif branch under test does not use them.
jest.mock('../components/markup/ObjectNode.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))
jest.mock('../components/markup/CodeBlockNode.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))
jest.mock('../components/markup/MarkdownNode.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))
jest.mock('../components/markup/NodeMarks.svelte', () => ({
  default: jest.requireActual('./mocks/EmptyMock.svelte').default
}))

function mentionsGiphy (target: HTMLElement): boolean {
  return target.innerHTML.includes('giphy.com')
}

async function settle (): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await tick()
    await Promise.resolve()
  }
}

const externalGif: MarkupNode = { type: MarkupNodeType.gif, attrs: { src: GIPHY_URL, alt: 'happy dance' } }
const libraryGif: MarkupNode = { type: MarkupNodeType.gif, attrs: { 'file-id': 'blob-1', alt: 'library' } }

describe('click-to-load for external GIFs in sent messages', () => {
  afterEach(() => {
    mockSettingsStore.set({ enabled: true, autoLoadExternal: false })
  })

  it('ExternalGif renders a placeholder with the title and no GIPHY URL until clicked', async () => {
    const target = document.createElement('div')
    const component = new ExternalGif({ target, props: { src: GIPHY_URL, alt: 'happy dance' } })
    await settle()

    expect(target.querySelector('img')).toBeNull()
    expect(mentionsGiphy(target)).toBe(false)
    const button = target.querySelector('button')
    expect(button).not.toBeNull()
    expect(button?.title).toBe('happy dance')
    expect(button?.textContent).toContain('happy dance')

    button?.click()
    await settle()

    const img = target.querySelector('img')
    expect(img?.getAttribute('src')).toBe(GIPHY_URL)
    expect(img?.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(target.querySelector('button')).toBeNull()

    component.$destroy()
  })

  it('ExternalGif asks for a new click when the URL changes after a load', async () => {
    const target = document.createElement('div')
    const component = new ExternalGif({ target, props: { src: GIPHY_URL, alt: 'happy dance' } })
    await settle()
    target.querySelector('button')?.click()
    await settle()
    expect(target.querySelector('img')?.getAttribute('src')).toBe(GIPHY_URL)

    const other = 'https://media3.giphy.com/media/def/giphy.gif'
    component.$set({ src: other })
    await settle()

    expect(target.querySelector('img')).toBeNull()
    expect(target.innerHTML).not.toContain('media3.giphy.com')
    expect(target.querySelector('button')).not.toBeNull()

    component.$destroy()
  })

  it('NodeContent (full message) does not put the GIPHY URL in the DOM until the reader clicks', async () => {
    const target = document.createElement('div')
    const component = new NodeContent({ target, props: { node: externalGif } })
    await settle()

    expect(target.querySelector('img')).toBeNull()
    expect(mentionsGiphy(target)).toBe(false)

    target.querySelector('button')?.click()
    await settle()

    expect(target.querySelector('img')?.getAttribute('src')).toBe(GIPHY_URL)

    component.$destroy()
  })

  it('LiteNodeContent (preview) does not put the GIPHY URL in the DOM until the reader clicks', async () => {
    const target = document.createElement('div')
    const component = new LiteNodeContent({ target, props: { node: externalGif } })
    await settle()

    expect(target.querySelector('img')).toBeNull()
    expect(mentionsGiphy(target)).toBe(false)

    target.querySelector('button')?.click()
    await settle()

    expect(target.querySelector('img')?.getAttribute('src')).toBe(GIPHY_URL)

    component.$destroy()
  })

  it('a library GIF (workspace blob) in NodeContent still loads without a click', async () => {
    const target = document.createElement('div')
    const component = new NodeContent({ target, props: { node: libraryGif } })
    await settle()

    expect(target.querySelector('img')?.getAttribute('src')).toBe('blob:workspace-library-gif')
    expect(target.querySelector('button.externalGif')).toBeNull()

    component.$destroy()
  })

  // The workspace admin's setting: for workspaces whose privacy rules allow it, GIPHY GIFs load
  // without a click in every read-only view.
  it('loads GIPHY GIFs without a click in all three views when automatic loading is on', async () => {
    mockSettingsStore.set({ enabled: true, autoLoadExternal: true })
    for (const [Comp, props] of [
      [ExternalGif, { src: GIPHY_URL, alt: 'happy dance' }],
      [NodeContent, { node: externalGif }],
      [LiteNodeContent, { node: externalGif }]
    ] as any[]) {
      const target = document.createElement('div')
      const component = new Comp({ target, props })
      await settle()

      expect(target.querySelector('button')).toBeNull()
      expect(target.querySelector('img')?.getAttribute('src')).toBe(GIPHY_URL)
      expect(target.querySelector('img')?.getAttribute('referrerpolicy')).toBe('no-referrer')

      component.$destroy()
    }
  })

  it('goes back to click-to-load when automatic loading is turned off again', async () => {
    mockSettingsStore.set({ enabled: true, autoLoadExternal: true })
    const target = document.createElement('div')
    const component = new ExternalGif({ target, props: { src: GIPHY_URL, alt: 'happy dance' } })
    await settle()
    expect(target.querySelector('img')).not.toBeNull()

    mockSettingsStore.set({ enabled: true, autoLoadExternal: false })
    await settle()

    expect(target.querySelector('img')).toBeNull()
    expect(target.innerHTML).not.toContain('giphy.com')
    expect(target.querySelector('button')).not.toBeNull()

    component.$destroy()
  })
})
