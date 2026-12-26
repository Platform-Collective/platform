// SPDX-License-Identifier: EPL-2.0
import type { reduceCalls } from '@hcengineering/core'
import type { Location } from '@hcengineering/ui'
import type { WorkbenchTab } from '@hcengineering/workbench'
import { get, writable } from 'svelte/store'

import WorkbenchTabPresenter from '../components/WorkbenchTabPresenter.svelte'

function route (page: string): Location {
  return { path: ['workbench', 'workspace', 'tracker', page] }
}

function makeTab (page: string): WorkbenchTab {
  return {
    _id: page as WorkbenchTab['_id'],
    _class: 'workbench:class:WorkbenchTab' as WorkbenchTab['_class'],
    space: 'core:space:Workspace' as WorkbenchTab['space'],
    attachedTo: 'account' as WorkbenchTab['attachedTo'],
    location: route(page).path.join('/'),
    isPinned: false,
    modifiedOn: 0,
    modifiedBy: 'person' as WorkbenchTab['modifiedBy']
  }
}

const active = makeTab('A')
const background = makeTab('Saved')
const rawLocation = writable(route('A'))
const tabIdStore = writable(active._id)
const tabsStore = writable([active, background])
const languageStore = writable('en')
const commit = jest.fn(async () => {})
const diffUpdate = jest.fn(async () => {})
const getTabDataByLocation = jest.fn(async (location: Location) => {
  const page = location.path[3]
  return { label: page, icon: `${page}-icon` }
})

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual<Record<string, unknown>>('@hcengineering/platform'),
  __esModule: true,
  translate: async (label: string, _params: unknown, lang: string) => (lang === 'en' ? label : `${label} (${lang})`)
}))

jest.mock('@hcengineering/presentation', () => ({
  ComponentExtensions: jest.requireActual('./SlotStub.svelte').default,
  getClient: () => ({
    apply: () => ({ commit }),
    diffUpdate
  }),
  reduceCalls: jest.requireActual<{ reduceCalls: typeof reduceCalls }>('@hcengineering/core').reduceCalls
}))

jest.mock('@hcengineering/ui', () => ({
  getCurrentLocation: () => get(rawLocation),
  Icon: jest.requireActual('./SlotStub.svelte').default,
  get languageStore () {
    return languageStore
  },
  locationToUrl: (location: Location) => location.path.join('/'),
  ModernTab: jest.requireActual('./WorkbenchTabStub.svelte').default,
  get rawLocation () {
    return rawLocation
  }
}))

jest.mock('@hcengineering/view', () => ({ __esModule: true, default: { icon: { PinTack: 'pin' } } }))
jest.mock('@hcengineering/view-resources', () => ({ showMenu: jest.fn() }))
jest.mock('../plugin', () => ({
  __esModule: true,
  default: { extensions: { WorkbenchTabExtensions: 'extensions' } }
}))
jest.mock('../workbench', () => ({
  get getTabDataByLocation () {
    return getTabDataByLocation
  },
  getTabLocation: (tab: WorkbenchTab) => ({ path: tab.location.split('/') }),
  get tabIdStore () {
    return tabIdStore
  },
  get tabsStore () {
    return tabsStore
  }
}))

const components: WorkbenchTabPresenter[] = []

async function flush (): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

function render (tab: WorkbenchTab): HTMLElement {
  const target = document.createElement('div')
  const component = new WorkbenchTabPresenter({ target, props: { tab } })
  components.push(component)
  return target
}

function expectTab (target: HTMLElement, label: string, icon: string): void {
  expect(target.querySelector('[data-testid="tab-label"]')?.textContent).toBe(label)
  expect(target.querySelector('[data-testid="tab-icon"]')?.textContent).toBe(icon)
}

beforeEach(() => {
  getTabDataByLocation.mockClear()
  commit.mockClear()
  diffUpdate.mockClear()
  rawLocation.set(route('A'))
  tabIdStore.set(active._id)
  languageStore.set('en')
})

afterEach(() => {
  for (const component of components.splice(0)) component.$destroy()
})

test('the active tab title and icon follow navigation without a tab update', async () => {
  const target = render(active)
  const inactiveTarget = render(background)

  await flush()
  expectTab(target, 'A', 'A-icon')
  expectTab(inactiveTarget, 'Saved', 'Saved-icon')

  rawLocation.set(route('B'))

  await flush()
  expectTab(target, 'B', 'B-icon')
  expectTab(inactiveTarget, 'Saved', 'Saved-icon')
})

test('switching tabs changes which tab uses the visible URL, and language changes retranslate both titles', async () => {
  const target = render(active)
  const otherTarget = render(background)

  await flush()
  tabIdStore.set(background._id)
  rawLocation.set(route('B'))
  await flush()
  expectTab(target, 'A', 'A-icon')
  expectTab(otherTarget, 'B', 'B-icon')

  languageStore.set('de')
  await flush()
  expectTab(target, 'A (de)', 'A-icon')
  expectTab(otherTarget, 'B (de)', 'B-icon')
})

test('ignores a stale result and resolves the latest route and language after a burst', async () => {
  const first = Promise.withResolvers<{ label: string, icon: string }>()
  const latest = Promise.withResolvers<{ label: string, icon: string }>()
  getTabDataByLocation.mockReturnValueOnce(first.promise).mockReturnValueOnce(latest.promise)
  const target = render(active)
  await flush()

  rawLocation.set(route('B'))
  await flush()
  rawLocation.set(route('C'))
  languageStore.set('de')
  await flush()
  expect(getTabDataByLocation).toHaveBeenCalledTimes(1)

  first.resolve({ label: 'Stale', icon: 'stale-icon' })
  await flush()
  expect(target.querySelector('[data-testid="tab-label"]')?.textContent).not.toBe('Stale (de)')
  expect(target.querySelector('[data-testid="tab-label"]')?.textContent).not.toBe('Stale')
  expect(target.querySelector('[data-testid="tab-icon"]')?.textContent).not.toBe('stale-icon')
  expect(getTabDataByLocation.mock.calls.map(([location]) => location.path[3])).toEqual(['A', 'C'])

  latest.resolve({ label: 'C', icon: 'C-icon' })
  await flush()
  expectTab(target, 'C (de)', 'C-icon')
})

test('does not persist a delayed title after switching workspaces', async () => {
  const title = Promise.withResolvers<{ label: string, icon: string }>()
  getTabDataByLocation.mockReturnValueOnce(title.promise)
  render(active)
  await flush()

  tabIdStore.set(background._id)
  rawLocation.set({ path: ['workbench', 'other-workspace', 'tracker', 'Saved'] })
  await flush()
  diffUpdate.mockClear()

  title.resolve({ label: 'A', icon: 'A-icon' })
  await flush()

  expect(diffUpdate).not.toHaveBeenCalledWith(active, { name: 'A' })
})
