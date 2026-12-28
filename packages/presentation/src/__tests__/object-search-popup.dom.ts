// SPDX-License-Identifier: EPL-2.0

import { tick } from 'svelte'
import type * as SvelteStore from 'svelte/store'

const mockCategory = { _id: 'issues', query: 'issue-search', label: 'Issues' }
const mockSearch = jest.fn()
const mockIssue = { _id: 'visible-issue' }

jest.mock('../utils', () => ({
  getClient: () => ({ findAll: async () => [mockCategory] })
}))
jest.mock('..', () => ({
  hasResource: () => true,
  reduceCalls: jest.requireActual('@hcengineering/core').reduceCalls
}))
jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  getResource: async () => mockSearch,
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

jest.mock('../../../../packages/ui/src/components/Button.svelte', () => ({
  __esModule: true,
  default: jest.requireActual('./ObjectSearchFixture.svelte').default
}))

jest.mock('../../../../packages/ui/src/components/Spinner.svelte', () => ({
  __esModule: true,
  default: jest.requireActual('./ObjectSearchFixture.svelte').default
}))
