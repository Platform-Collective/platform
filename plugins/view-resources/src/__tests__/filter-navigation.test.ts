// SPDX-License-Identifier: EPL-2.0

import type { Class, Doc, Ref } from '@hcengineering/core'
import type { Location } from '@hcengineering/ui'
import type { Filter } from '@hcengineering/view'
import { resolvedLocationStore } from '@hcengineering/ui'
import { get } from 'svelte/store'
import { createFilterPersistence, makeFilterStorageKey } from '../filter-persistence'
import { filterStore, navigationFilterStore, setFilters, takeNavigationFilters } from '../filter'

jest.mock('@hcengineering/core', () => ({}))
jest.mock('@hcengineering/platform', () => ({}))
jest.mock('@hcengineering/presentation', () => ({}))
jest.mock('@hcengineering/ui', () => {
  const { writable } = jest.requireActual('svelte/store')
  return { resolvedLocationStore: writable({ path: ['workbench', 'workspace'] }) }
})
jest.mock('../plugin', () => ({}))

const location: Location = { path: ['workbench', 'workspace', 'tracker', 'all-issues'] }
const issueClass = 'tracker:class:Issue' as Ref<Class<Doc>>
const filters = [
  { index: 1, key: { key: 'attachedTo' }, value: ['parent'], modes: [], mode: 'in' }
] as unknown as Filter[]

describe('navigation filter requests', () => {
  const resolved = resolvedLocationStore

  beforeEach(() => {
    filterStore.set([])
    navigationFilterStore.set(undefined)
    resolved.set({ path: ['workbench', 'workspace', 'tracker', 'my-issues'] })
  })

  it('queues the destination and class without changing or saving outgoing filters', () => {
    const onRemove = jest.fn()
    const outgoing = [{ ...filters[0], onRemove }]
    filterStore.set(outgoing)
    const subscriber = jest.fn()
    const unsubscribe = filterStore.subscribe(subscriber)
    subscriber.mockClear()
    setFilters(filters, location, issueClass)
    expect(get(navigationFilterStore)).toMatchObject({ location, filters, _class: issueClass })
    expect(get(filterStore)).toBe(outgoing)
    expect(subscriber).not.toHaveBeenCalled()
    expect(onRemove).not.toHaveBeenCalled()
    unsubscribe()
  })

  it('keeps the latest navigation request, including a reset with no known destination class', () => {
    setFilters(filters, location, issueClass)
    setFilters([], location)
    expect(get(navigationFilterStore)).toMatchObject({ location, filters: [], _class: undefined })
  })

  it('still applies ordinary filter changes immediately and releases previous filters', () => {
    const onRemove = jest.fn()
    filterStore.set([{ ...filters[0], onRemove }])
    setFilters(filters)
    expect(onRemove).toHaveBeenCalledTimes(1)
    expect(get(filterStore)).toBe(filters)
    expect(get(navigationFilterStore)).toBeUndefined()
  })

  it('shares the one-visit override between destination controllers', () => {
    setFilters(filters, location, issueClass)
    resolved.set(location)
    expect(takeNavigationFilters(location, issueClass)).toBe(filters)
    expect(get(navigationFilterStore)).toBeUndefined()
    expect(takeNavigationFilters(location, issueClass)).toBe(filters)
  })

  it('does not hand the filters to a view of another location or class', () => {
    setFilters(filters, location, issueClass)
    const otherView: Location = { path: ['workbench', 'workspace', 'tracker', 'my-issues'] }
    expect(takeNavigationFilters(otherView, issueClass)).toBeUndefined()
    expect(takeNavigationFilters(location, 'other' as Ref<Class<Doc>>)).toBeUndefined()
    expect(takeNavigationFilters(location, issueClass)).toBe(filters)
  })

  it('drops filters that no view picked up once the destination is left', () => {
    setFilters(filters, location, issueClass)
    resolved.set(location)
    resolved.set({ path: ['workbench', 'workspace', 'tracker', 'my-issues'] })
    expect(get(navigationFilterStore)).toBeUndefined()
    resolved.set(location)
    expect(takeNavigationFilters(location, issueClass)).toBeUndefined()
  })

  it('keeps queued filters while the navigation to the destination is still pending', () => {
    setFilters(filters, location, issueClass)
    resolved.set({ path: ['workbench', 'workspace', 'tracker', 'my-issues'], fragment: 'panel' })
    expect(get(navigationFilterStore)).toBeDefined()
    resolved.set({ ...location, query: { mode: 'list' } })
    expect(takeNavigationFilters(location, issueClass)).toBe(filters)
  })
})

it('drops an unclaimed request when the router resolves a different destination', () => {
  navigationFilterStore.set(undefined)
  resolvedLocationStore.set({ path: ['workbench', 'workspace', 'tracker', 'origin'] })
  setFilters(filters, location, issueClass)
  resolvedLocationStore.set({ path: ['workbench', 'workspace', 'tracker', 'resolved-id'] })
  expect(get(navigationFilterStore)).toBeUndefined()
  resolvedLocationStore.set(location)
  expect(takeNavigationFilters(location, issueClass)).toBeUndefined()
})

const controllerHandoffCases = [
  { override: filters, expected: filters },
  { override: [], expected: [] },
  {
    override: [...filters, { ...filters[0], value: ['another-parent'] }],
    expected: [...filters, { ...filters[0], index: 2, value: ['another-parent'] }]
  }
]

it.each(controllerHandoffCases)(
  'preserves navigation filters across destination controller handoff: %p',
  ({ override, expected }) => {
    navigationFilterStore.set(undefined)
    resolvedLocationStore.set({ path: ['workbench', 'workspace', 'tracker', 'my-issues'] })
    const key = makeFilterStorageKey(location, issueClass)
    const draft = [{ ...filters[0], value: ['draft'] }] as unknown as Filter[]
    const values = new Map([[key, JSON.stringify(draft)]])
    const storage = {
      get length () {
        return values.size
      },
      getItem: (key: string) => values.get(key) ?? null,
      key: (index: number) => Array.from(values.keys())[index] ?? null,
      setItem: jest.fn((key: string, value: string) => values.set(key, value)),
      removeItem: jest.fn((key: string) => values.delete(key))
    }
    const outgoing = createFilterPersistence(storage, setFilters)
    outgoing.load('origin', false)
    setFilters(override, location, issueClass)
    resolvedLocationStore.set(location)
    // The outgoing component sees the resolved target before the new one mounts.
    outgoing.load(key, false, takeNavigationFilters(location, issueClass))
    const applied = get(filterStore)
    expect(applied).toEqual(expected)
    const destination = createFilterPersistence(storage, setFilters)
    destination.load(key, false, takeNavigationFilters(location, issueClass))
    expect(get(filterStore)).toBe(applied)
    expect(get(navigationFilterStore)).toBeUndefined()
    // Svelte can deliver these subscribers after load() has returned.
    outgoing.save(key, applied, false)
    destination.save(key, get(filterStore), false)
    expect(values.get(key)).toBe(JSON.stringify(draft))
    expect(storage.setItem).not.toHaveBeenCalled()
    expect(storage.removeItem).not.toHaveBeenCalled()

    // Even a destination without a filter component expires the one-visit override.
    resolvedLocationStore.set({ path: ['workbench', 'workspace', 'time'] })
    resolvedLocationStore.set(location)
    createFilterPersistence(storage, setFilters).load(key, false, takeNavigationFilters(location, issueClass))
    expect(get(filterStore)).toEqual(draft)
  }
)

it('does not replay the navigation override after a user edit or a new navigation request', () => {
  navigationFilterStore.set(undefined)
  resolvedLocationStore.set({ path: ['workbench', 'workspace', 'tracker', 'my-issues'] })
  setFilters(filters, location, issueClass)
  resolvedLocationStore.set(location)
  expect(takeNavigationFilters(location, issueClass)).toBe(filters)
  setFilters(filters)
  const edited = [{ ...filters[0], value: ['edited'] }]
  setFilters(edited)
  expect(takeNavigationFilters(location, issueClass)).toBeUndefined()
  resolvedLocationStore.set({ ...location, fragment: 'panel' })
  expect(takeNavigationFilters(location, issueClass)).toBeUndefined()
  expect(get(filterStore)).toBe(edited)

  setFilters([], location, issueClass)
  expect(takeNavigationFilters(location, issueClass)).toEqual([])
  setFilters(filters, { path: ['workbench', 'workspace', 'tracker', 'other'] }, issueClass)
  expect(takeNavigationFilters(location, issueClass)).toBeUndefined()
})
