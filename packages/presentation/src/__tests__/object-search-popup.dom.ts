// SPDX-License-Identifier: EPL-2.0

import { tick } from 'svelte'
import type * as SvelteStore from 'svelte/store'

const mockCategory = { _id: 'issues', query: 'issue-search', label: 'Issues' }
const mockOtherCategory = { _id: 'other', query: 'other-search', label: 'Other' }
const mockLastCategory = { _id: 'last', query: 'last-search', label: 'Last' }
let mockCategories = [mockCategory]
const mockSearch = jest.fn()
const mockOtherSearch = jest.fn()
const mockLastSearch = jest.fn()
const mockIssue = { _id: 'visible-issue' }

jest.mock('../utils', () => ({
  getClient: () => ({ findAll: async () => mockCategories })
}))
jest.mock('..', () => ({
  hasResource: () => true,
  reduceCalls: jest.requireActual('@hcengineering/core').reduceCalls
}))
jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  getResource: async (resource: string) => {
    if (resource === mockLastCategory.query) return mockLastSearch
    return resource === mockOtherCategory.query ? mockOtherSearch : mockSearch
  },
  translateCB: (label: string, _params: unknown, _language: string, set: (value: string) => void) => {
    set(label)
  }
}))
jest.mock('@hcengineering/theme', () => {
  const { readable } = jest.requireActual<typeof SvelteStore>('svelte/store')
  return { themeStore: readable({ language: 'en' }) }
})
jest.mock('@hcengineering/ui', () => {
  const { readable } = jest.requireActual<typeof SvelteStore>('svelte/store')
  const empty = jest.requireActual('./ObjectSearchFixture.svelte').default
  return {
    __esModule: true,
    default: { string: { Suggested: 'Suggested' } },
    FocusHandler: empty,
    Icon: empty,
    Label: empty,
    EditWithIcon: jest.requireActual('../../../../packages/ui/src/components/EditWithIcon.svelte').default,
    ListView: jest.requireActual('../../../../packages/ui/src/components/ListView.svelte').default,
    createFocusManager: () => ({}),
    mouseAttractor: (handler: () => void) => handler,
    deviceOptionsStore: readable({ isMobile: true }),
    resizeObserver: () => ({ destroy: () => {} }),
    tooltip: () => ({ destroy: () => {} })
  }
})
jest.mock('../../../../packages/ui/src/components/Icon.svelte', () => ({
  __esModule: true,
  default: jest.requireActual('./ObjectSearchFixture.svelte').default
}))

const ObjectSearchPopup = jest.requireActual('../components/ObjectSearchPopup.svelte').default
const searchResult = { doc: mockIssue, component: jest.requireActual('./ObjectSearchFixture.svelte').default }

async function flushSearch (): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  await tick()
}

function mountSearch (query: string): { target: HTMLDivElement, destroy: () => void } {
  const target = document.createElement('div')
  document.body.append(target)
  const popup = new ObjectSearchPopup({ target, props: { query } })
  return {
    target,
    destroy: () => {
      popup.$destroy()
      target.remove()
      mockCategories = [mockCategory]
    }
  }
}

test('settles an empty query and shows a result after typing again', async () => {
  const result = { doc: mockIssue, component: jest.requireActual('./ObjectSearchFixture.svelte').default }
  let requests = 0
  mockSearch.mockImplementation(async (_client, query: string) => {
    if (query === 'unknown') {
      // Bound the old microtask loop so it fails at the assertion and leaves the runner responsive.
      if (++requests > 5) return await new Promise<never>(() => {})
      return []
    }
    return [result]
  })
  const target = document.createElement('div')
  document.body.append(target)
  const popup = new ObjectSearchPopup({ target, props: { query: 'unknown' } })

  try {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect(target.querySelector('[role="status"]')).not.toBeNull()
    expect(requests).toBe(1)
    const input = target.querySelector('input') as HTMLInputElement
    input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }))
    input.value = 'visible'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    await tick()
    expect(target.querySelector('[role="status"]')).toBeNull()
    const row = target.querySelector<HTMLDivElement>('.ap-menuItem.withComp')
    expect(row).not.toBeNull()
  } finally {
    popup.$destroy()
    target.remove()
  }
})

test('discards an outdated empty response before showing the latest result', async () => {
  let finishOld: (value: never[]) => void = () => {}
  const oldResult = new Promise<never[]>((resolve) => {
    finishOld = resolve
  })
  const result = { doc: mockIssue, component: jest.requireActual('./ObjectSearchFixture.svelte').default }
  mockSearch.mockImplementation(async (_client, query: string) => (query === 'old' ? await oldResult : [result]))
  const target = document.createElement('div')
  document.body.append(target)
  const popup = new ObjectSearchPopup({ target, props: { query: 'old' } })
  try {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    const input = target.querySelector('input') as HTMLInputElement
    input.value = 'new'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await tick()
    finishOld([])
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    await tick()
    expect(target.querySelector('[role="status"]')).toBeNull()
    expect(target.querySelector('.ap-menuItem.withComp')).not.toBeNull()
  } finally {
    popup.$destroy()
    target.remove()
  }
})

test('ignores a stale category response after the query changes back', async () => {
  mockCategories = [mockCategory, mockOtherCategory]
  const result = { doc: mockIssue, component: jest.requireActual('./ObjectSearchFixture.svelte').default }
  let finishOld: (value: Array<typeof result>) => void = () => {}
  const oldOther = new Promise<Array<typeof result>>((resolve) => {
    finishOld = resolve
  })
  mockSearch.mockResolvedValue([])
  mockOtherSearch
    .mockReset()
    .mockImplementationOnce(async () => await oldOther)
    .mockResolvedValue([])
  const target = document.createElement('div')
  document.body.append(target)
  const popup = new ObjectSearchPopup({ target, props: { query: 'first' } })
  try {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    const input = target.querySelector('input') as HTMLInputElement
    input.value = 'second'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    input.value = 'first'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    expect(mockOtherSearch).toHaveBeenCalledTimes(3)
    finishOld([result])
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    await tick()
    expect(target.querySelectorAll('.tab')[0].classList.contains('selected')).toBe(true)
  } finally {
    popup.$destroy()
    target.remove()
    mockCategories = [mockCategory]
  }
})

test.each(['pending', 'failed'])('shows selected category results when another category is %s', async (state) => {
  mockCategories = [mockCategory, mockOtherCategory]
  mockSearch.mockResolvedValue([
    { doc: mockIssue, component: jest.requireActual('./ObjectSearchFixture.svelte').default }
  ])
  mockOtherSearch.mockImplementation(async () => {
    if (state === 'failed') throw new Error('Other category failed')
    return await new Promise<never>(() => {})
  })
  const error = jest.spyOn(console, 'error').mockImplementation(() => {})
  const target = document.createElement('div')
  document.body.append(target)
  const popup = new ObjectSearchPopup({ target, props: { query: 'visible' } })
  try {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    await tick()
    expect(mockOtherSearch).toHaveBeenCalled()
    expect(target.querySelector('.ap-menuItem.withComp')).not.toBeNull()
  } finally {
    popup.$destroy()
    target.remove()
    mockCategories = [mockCategory]
    error.mockRestore()
  }
})

test.each(['empty', 'match'])(
  'waits for another category before deciding whether there are no matches (%s)',
  async (state) => {
    mockCategories = [mockCategory, mockOtherCategory]
    mockSearch.mockResolvedValue([])
    let finishOther: (value: Array<typeof searchResult>) => void = () => {}
    const otherResult = new Promise<Array<typeof searchResult>>((resolve) => {
      finishOther = resolve
    })
    mockOtherSearch.mockReset().mockImplementationOnce(async () => await otherResult)
    const matches = state === 'match' ? [searchResult] : []
    mockOtherSearch.mockResolvedValue(matches)

    const { target, destroy } = mountSearch('searched')
    try {
      await flushSearch()
      expect(mockOtherSearch).toHaveBeenCalledTimes(1)
      expect(target.querySelector('[role="status"]')).toBeNull()

      finishOther(matches)
      await flushSearch()
      if (state === 'match') {
        expect(target.querySelectorAll('.tab')[1].classList.contains('selected')).toBe(true)
        expect(target.querySelector('.ap-menuItem.withComp')).not.toBeNull()
        expect(target.querySelector('[role="status"]')).toBeNull()
      } else {
        expect(target.querySelector('[role="status"]')).not.toBeNull()
      }
    } finally {
      destroy()
    }
  }
)

test.each(['selected', 'other'])(
  'continues after the %s category fails and leaves the empty status hidden',
  async (state) => {
    mockCategories = [mockCategory, mockOtherCategory, mockLastCategory]
    mockSearch.mockResolvedValue([])
    mockOtherSearch.mockResolvedValue([])
    mockLastSearch.mockReset().mockResolvedValue([])
    const failingSearch = state === 'selected' ? mockSearch : mockOtherSearch
    failingSearch.mockRejectedValue(new Error('Category failed'))
    const error = jest.spyOn(console, 'error').mockImplementation(() => {})

    const { target, destroy } = mountSearch('unknown')
    try {
      await flushSearch()
      expect(mockLastSearch).toHaveBeenCalledTimes(1)
      expect(target.querySelector('[role="status"]')).toBeNull()
    } finally {
      destroy()
      error.mockRestore()
    }
  }
)

test('keeps a previously available tab enabled and keyboard-selectable while refreshing categories', async () => {
  mockCategories = [mockCategory, mockOtherCategory]
  mockSearch.mockResolvedValue([searchResult])
  mockOtherSearch
    .mockResolvedValue([searchResult])
    .mockImplementationOnce(async () => [searchResult])
    .mockImplementationOnce(async () => await new Promise<never>(() => {}))

  const { target, destroy } = mountSearch('first')
  try {
    await flushSearch()
    const otherTab = target.querySelectorAll('.tab')[1]
    expect(otherTab.classList.contains('disabled')).toBe(false)
    const input = target.querySelector('input') as HTMLInputElement
    input.value = 'second'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await flushSearch()
    expect(target.querySelector('.ap-menuItem.withComp')).not.toBeNull()
    expect(otherTab.classList.contains('disabled')).toBe(false)

    input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Tab' }))
    await flushSearch()
    expect(otherTab.classList.contains('selected')).toBe(true)
  } finally {
    destroy()
  }
})

jest.mock('../../../../packages/ui/src/components/Button.svelte', () => ({
  __esModule: true,
  default: jest.requireActual('./ObjectSearchFixture.svelte').default
}))

jest.mock('../../../../packages/ui/src/components/Spinner.svelte', () => ({
  __esModule: true,
  default: jest.requireActual('./ObjectSearchFixture.svelte').default
}))
