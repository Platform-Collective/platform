/** @jest-environment jsdom */
//
// Copyright © 2026 Hardcore Engineering Inc.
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
import GifPickerPopup from '../components/GifPickerPopup.svelte'

const mockSettings = writable({ enabled: true, autoLoadExternal: false })

jest.mock('@hcengineering/presentation', () => ({
  gifSettings: { subscribe: (run: any) => mockSettings.subscribe(run) }
}))

jest.mock('@hcengineering/emoji', () => ({ default: { component: { EmojiPopup: 'emoji:component:EmojiPopup' } } }))

jest.mock('@hcengineering/gif', () => ({
  default: { string: { Emoji: 'Emoji', Giphy: 'GIPHY', Gifs: 'GIFs' } }
}))

jest.mock('@hcengineering/ui', () => ({
  Label: jest.requireActual('./mocks/LabelMock.svelte').default,
  Component: jest.requireActual('./mocks/ComponentMock.svelte').default,
  deviceOptionsStore: {
    subscribe: (run: (v: any) => void) => {
      run({ isMobile: false })
      return () => {}
    }
  }
}))

jest.mock('../components/GifLibraryTab.svelte', () => jest.requireActual('./mocks/PanelMock.svelte'))
jest.mock('../components/GiphyTab.svelte', () => jest.requireActual('./mocks/PanelMock.svelte'))
jest.mock('../giphy', () => ({ giphyConfigured: () => mockGiphyKey }))

let mockGiphyKey = false

async function mount (): Promise<{ target: HTMLDivElement, popup: GifPickerPopup }> {
  const target = document.createElement('div')
  const popup = new GifPickerPopup({ target })
  await tick()
  return { target, popup }
}

const tabIds = (target: HTMLElement): Array<string | null> =>
  Array.from(target.querySelectorAll('[role="tab"]')).map((t) => t.getAttribute('data-id'))

beforeEach(() => {
  mockSettings.set({ enabled: true, autoLoadExternal: false })
  mockGiphyKey = false
})

describe('GifPickerPopup and the workspace "enable GIFs" setting', () => {
  // Default for every existing workspace: nothing changes.
  it('shows the Emoji and GIFs tabs while the feature is on', async () => {
    const { target } = await mount()
    expect(tabIds(target)).toEqual(['tab-emoji', 'tab-gif'])
  })

  it('starts with the Emoji tab selected while the feature is on', async () => {
    const { target } = await mount()
    const selected = Array.from(target.querySelectorAll('[role="tab"][aria-selected="true"]'))
    expect(selected.map((t) => t.getAttribute('data-id'))).toEqual(['tab-emoji'])
  })

  it('adds the GIPHY tab only when a GIPHY key is configured', async () => {
    mockGiphyKey = true
    const { target } = await mount()
    expect(tabIds(target)).toEqual(['tab-emoji', 'tab-giphy', 'tab-gif'])
  })

  it('opens the regular emoji picker alone, with no tabs, when an admin turned GIFs off', async () => {
    mockGiphyKey = true
    mockSettings.set({ enabled: false, autoLoadExternal: false })
    const { target } = await mount()

    expect(target.querySelector('[role="tablist"]')).toBeNull()
    expect(target.querySelector('.panelMock')).toBeNull()
    const emoji = target.querySelectorAll('.componentMock')
    expect(emoji).toHaveLength(1)
    expect(emoji[0].getAttribute('data-is')).toBe('emoji:component:EmojiPopup')
  })

  it('closes once with the emoji result when an emoji is picked and GIFs are off', async () => {
    mockSettings.set({ enabled: false, autoLoadExternal: false })
    const { target, popup } = await mount()
    const onClose = jest.fn()
    popup.$on('close', (evt: CustomEvent) => {
      onClose(evt.detail)
    })

    target.querySelector('.componentMock')?.dispatchEvent(new CustomEvent('mockclose', { detail: { emoji: '😀' } }))
    await tick()

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledWith({ kind: 'emoji', emoji: '😀' })
  })

  it('switches while the picker is open when the setting changes', async () => {
    const { target } = await mount()
    expect(tabIds(target)).toHaveLength(2)

    mockSettings.set({ enabled: false, autoLoadExternal: false })
    await tick()
    expect(target.querySelector('[role="tablist"]')).toBeNull()

    mockSettings.set({ enabled: true, autoLoadExternal: false })
    await tick()
    expect(tabIds(target)).toHaveLength(2)
  })
})
