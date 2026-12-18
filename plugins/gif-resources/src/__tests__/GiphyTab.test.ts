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
import type { GiphyGif } from '../giphy'
import GiphyTab from '../components/GiphyTab.svelte'

const PAGE = 24
const DEBOUNCE_MS = 450

const gif = (id: string): GiphyGif => ({ id, title: id, previewUrl: '', url: '', width: 1, height: 1 })

const mockGiphyTrending = jest.fn()
const mockGiphySearch = jest.fn()

jest.mock('../giphy', () => ({
  giphyTrending: (...args: unknown[]) => mockGiphyTrending(...args),
  giphySearch: (...args: unknown[]) => mockGiphySearch(...args),
  GiphyRateLimited: class GiphyRateLimited extends Error {},
  mergeGifs: jest.requireActual('../giphy').mergeGifs
}))

jest.mock('@hcengineering/gif', () => ({
  default: {
    string: {
      SearchGiphy: 'Search',
      GiphyRateLimited: 'Rate limited',
      GiphyRateLimitedHint: 'Hint',
      GiphyUnavailable: 'Unavailable',
      GiphyUnavailableHint: 'Hint',
      NoResults: 'No results',
      NoResultsHint: 'Hint',
      Loading: 'Loading',
      LoadMore: 'Load more',
      PoweredByGiphy: 'Powered by GIPHY'
    }
  }
}))

jest.mock('@hcengineering/ui', () => ({
  Label: jest.requireActual('./mocks/LabelMock.svelte').default,
  Spinner: jest.requireActual('./mocks/SpinnerMock.svelte').default,
  IconSearch: jest.requireActual('./mocks/IconSearchMock.svelte').default,
  EditBox: jest.requireActual('./mocks/EditBoxMock.svelte').default
}))

function fullPage (prefix: string): { gifs: GiphyGif[], count: number } {
  const gifs = Array.from({ length: PAGE }, (_, i) => gif(`${prefix}-${i}`))
  return { gifs, count: PAGE }
}

async function settle (): Promise<void> {
  await tick()
  await tick()
  await Promise.resolve()
}

async function mount (active = true): Promise<{ target: HTMLDivElement, tab: GiphyTab }> {
  const target = document.createElement('div')
  const tab = new GiphyTab({ target, props: { active } })
  await settle()
  return { target, tab }
}

async function typeQuery (target: HTMLDivElement, value: string): Promise<void> {
  const input = target.querySelector<HTMLInputElement>('.editBoxMock')
  if (input === null) throw new Error('missing search input')
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
}

beforeEach(() => {
  jest.useFakeTimers()
  jest.clearAllMocks()
  mockGiphyTrending.mockResolvedValue(fullPage('trend'))
  mockGiphySearch.mockImplementation(async (q: string, _limit: number, offset: number) => fullPage(`${q}-${offset}`))
})

afterEach(() => {
  jest.useRealTimers()
})

test('clearing the search input before debounce fires does not search for the erased term', async () => {
  const { target } = await mount()
  await settle()
  expect(mockGiphyTrending).toHaveBeenCalledTimes(1)

  await typeQuery(target, 'cats')
  await typeQuery(target, '')

  jest.advanceTimersByTime(DEBOUNCE_MS)
  await settle()

  expect(mockGiphySearch).not.toHaveBeenCalled()
  expect(mockGiphyTrending).toHaveBeenCalledTimes(1)
})

test('changing the query and typing it back before debounce does not send another search', async () => {
  const { target } = await mount()
  await settle()

  await typeQuery(target, 'cats')
  jest.advanceTimersByTime(DEBOUNCE_MS)
  await settle()
  expect(mockGiphySearch).toHaveBeenCalledTimes(1)

  await typeQuery(target, 'dogs')
  await typeQuery(target, 'cats')

  jest.advanceTimersByTime(DEBOUNCE_MS)
  await settle()

  expect(mockGiphySearch).toHaveBeenCalledTimes(1)
})

test('a search response that lands after the input changed does not repaint the grid', async () => {
  let finishSearch: (page: { gifs: GiphyGif[], count: number }) => void = () => {}
  const pending = new Promise<{ gifs: GiphyGif[], count: number }>((resolve) => {
    finishSearch = resolve
  })
  mockGiphySearch.mockImplementationOnce(() => pending)

  const { target } = await mount()
  await settle()

  await typeQuery(target, 'cats')
  jest.advanceTimersByTime(DEBOUNCE_MS)
  await settle()
  expect(mockGiphySearch).toHaveBeenCalledTimes(1)

  await typeQuery(target, '')
  finishSearch(fullPage('cats'))
  await settle()

  expect(target.querySelector('[title^="cats-"]')).toBeNull()
})

test('load more stays off until the debounced search matches the current query', async () => {
  const { target } = await mount()
  await settle()
  mockGiphySearch.mockResolvedValueOnce(fullPage('alpha-0'))

  await typeQuery(target, 'alpha')
  jest.advanceTimersByTime(DEBOUNCE_MS)
  await settle()

  expect(mockGiphySearch).toHaveBeenLastCalledWith('alpha', PAGE, 0, expect.any(AbortSignal))

  await typeQuery(target, 'beta')
  const more = target.querySelector<HTMLButtonElement>('.giphyTab-more')
  expect(more).not.toBeNull()
  expect(more?.disabled).toBe(true)

  more?.click()
  await settle()
  expect(mockGiphySearch).toHaveBeenCalledTimes(1)

  jest.advanceTimersByTime(DEBOUNCE_MS)
  await settle()
  expect(mockGiphySearch).toHaveBeenLastCalledWith('beta', PAGE, 0, expect.any(AbortSignal))
})

test('returning to a term whose first page was discarded fetches it again at offset zero', async () => {
  let finishBeta: (page: { gifs: GiphyGif[], count: number }) => void = () => {}
  const beta = new Promise<{ gifs: GiphyGif[], count: number }>((resolve) => {
    finishBeta = resolve
  })
  mockGiphySearch.mockResolvedValueOnce(fullPage('alpha-0')).mockImplementationOnce(() => beta)

  const { target } = await mount()
  await settle()

  await typeQuery(target, 'alpha')
  jest.advanceTimersByTime(DEBOUNCE_MS)
  await settle()
  expect(target.querySelector('[title^="alpha-"]')).not.toBeNull()

  await typeQuery(target, 'beta')
  jest.advanceTimersByTime(DEBOUNCE_MS)
  await settle()
  expect(mockGiphySearch).toHaveBeenCalledTimes(2)

  await typeQuery(target, 'gamma')
  finishBeta(fullPage('beta-0'))
  await settle()
  expect(target.querySelector('[title^="beta-"]')).toBeNull()

  await typeQuery(target, 'beta')
  jest.advanceTimersByTime(DEBOUNCE_MS)
  await settle()

  expect(mockGiphySearch).toHaveBeenCalledTimes(3)
  expect(mockGiphySearch).toHaveBeenLastCalledWith('beta', PAGE, 0, expect.any(AbortSignal))
  expect(target.querySelector('[title^="beta-"]')).not.toBeNull()
})

test('the initial trending page is not lost when the input changed and was cleared before the search started', async () => {
  let finishTrending: (page: { gifs: GiphyGif[], count: number }) => void = () => {}
  const trending = new Promise<{ gifs: GiphyGif[], count: number }>((resolve) => {
    finishTrending = resolve
  })
  mockGiphyTrending.mockImplementationOnce(() => trending)

  const { target } = await mount()
  await settle()
  expect(mockGiphyTrending).toHaveBeenCalledTimes(1)

  await typeQuery(target, 'cats')
  finishTrending(fullPage('trend'))
  await settle()

  await typeQuery(target, '')
  jest.advanceTimersByTime(DEBOUNCE_MS)
  await settle()

  expect(mockGiphyTrending).toHaveBeenCalledTimes(2)
  expect(mockGiphyTrending).toHaveBeenLastCalledWith(PAGE, 0, expect.any(AbortSignal))
})

test("the footer shows GIPHY's official attribution mark, not just text, and loads nothing from GIPHY", async () => {
  const { target } = await mount()

  const mark = target.querySelector<HTMLImageElement>('.giphyTab-attribution img')
  expect(mark).not.toBeNull()
  // Inlined, so showing the mark makes no request to GIPHY.
  expect(mark?.getAttribute('src')).toMatch(/^data:image\/png;base64,/)
  expect(mark?.getAttribute('width')).toBe('200')
  expect(mark?.getAttribute('height')).toBe('42')
  // The words stay available to screen readers.
  expect(target.querySelector('.giphyTab-attribution .giphyTab-visuallyHidden')).not.toBeNull()
})
