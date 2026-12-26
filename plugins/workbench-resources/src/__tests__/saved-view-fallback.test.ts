// SPDX-License-Identifier: EPL-2.0
import core, { AccountRole, setCurrentAccount, type AccountUuid, type PersonId } from '@hcengineering/core'
import { location, navigate, setResolvedLocation, type Location } from '@hcengineering/ui'
import view, { type Filter, type FilteredView } from '@hcengineering/view'
import { FilterButton, filterStore, getFilterKey, setFilters, updateFilter } from '@hcengineering/view-resources'
import { tick } from 'svelte'
import { get } from 'svelte/store'

import SavedView from '../components/SavedView.svelte'

const account = 'account' as AccountUuid
const person = 'person' as PersonId
const findOne = jest.fn()
const viewQueries = new Map<string, (views: FilteredView[]) => void>()

jest.mock('@hcengineering/presentation', () => ({
  createQuery: () => ({
    query: (_class: string, query: { attachedTo?: string }, callback: (views: FilteredView[]) => void) => {
      if (query.attachedTo !== undefined) viewQueries.set(query.attachedTo, callback)
    },
    unsubscribe: jest.fn()
  }),
  getClient: () => ({
    findOne,
    getHierarchy: () => ({ findClass: () => undefined, classHierarchyMixin: () => undefined })
  })
}))
jest.mock('@hcengineering/ui', () => jest.requireActual('../../../../packages/ui/src/location'))
jest.mock('../../../../packages/ui/src/popups', () => ({ closePopup: jest.fn() }))
jest.mock('@hcengineering/view-resources', () => {
  const { writable } = jest.requireActual<typeof import('svelte/store')>('svelte/store')
  return {
    ...jest.requireActual<Record<string, unknown>>('../../../view-resources/src/filter'),
    ...jest.requireActual<Record<string, unknown>>('../../../view-resources/src/filter/compare'),
    FilterButton: jest.requireActual('../../../view-resources/src/components/filter/FilterButton.svelte').default,
    TreeNode: jest.requireActual('./SlotStub.svelte').default,
    TreeItem: jest.requireActual('./SlotStub.svelte').default,
    activeViewlet: writable({}),
    viewOptionStore: writable(new Map()),
    setActiveViewletId: jest.fn(),
    setViewOptions: jest.fn()
  }
})
jest.mock('../../../view-resources/src/components/filter/FilterTypePopup.svelte', () => ({
  default: jest.requireActual('./SlotStub.svelte').default
}))

const ordinary: Location = { path: ['workbench', 'workspace', 'tracker', 'issues'], query: { mode: 'list' } }
const _class = core.class.Doc
const ordinaryKey = getFilterKey(_class, ordinary)
const statusLabel = 'Status' as Filter['key']['label']
const attribute: Filter['key']['attribute'] = {
  _id: 'status' as Filter['key']['attribute']['_id'],
  _class: core.class.Attribute,
  attributeOf: _class,
  name: 'status',
  label: statusLabel,
  space: core.space.Workspace,
  type: { _class: core.class.TypeString, label: statusLabel },
  modifiedOn: 0,
  modifiedBy: person
}

function filter (value: string): Filter {
  return {
    key: {
      _class,
      key: 'status',
      attribute,
      component: 'filter' as Filter['key']['component'],
      label: statusLabel
    },
    mode: 'in' as Filter['mode'],
    modes: [],
    value: [value],
    index: 1
  }
}

function savedView (id: string, overrides: Partial<FilteredView> = {}): FilteredView {
  return {
    _id: id as FilteredView['_id'],
    _class: view.class.FilteredView,
    space: core.space.Workspace,
    name: id,
    location: ordinary,
    filters: JSON.stringify([filter(id)]),
    createdBy: person,
    modifiedBy: person,
    modifiedOn: 0,
    users: [account],
    attachedTo: 'tracker',
    viewletId: null,
    ...overrides
  }
}

function open (id: string, loc = ordinary): void {
  navigate({ ...loc, query: { ...loc.query, filterViewId: id } })
}

let saved: SavedView
let button: FilterButton
let resolveLocation: () => void

beforeEach(() => {
  setCurrentAccount({
    uuid: account,
    role: AccountRole.User,
    primarySocialId: person,
    socialIds: [person],
    fullSocialIds: []
  })
  localStorage.clear()
  sessionStorage.clear()
  viewQueries.clear()
  findOne.mockReset()
  setFilters([])
  localStorage.setItem(ordinaryKey, JSON.stringify([filter('ordinary')]))
  resolveLocation = location.subscribe(setResolvedLocation)
  navigate(ordinary, true)
  const target = document.createElement('div')
  saved = new SavedView({ target, props: { alias: 'tracker' } })
  button = new FilterButton({ target, props: { _class } })
})

afterEach(() => {
  saved.$destroy()
  button.$destroy()
  resolveLocation()
})

test.each(['missing', 'inaccessible', 'deleted'])(
  'falls back to the ordinary draft when a saved view is %s',
  async (kind) => {
    const view = savedView(kind)
    if (kind === 'deleted') {
      viewQueries.get('tracker')?.([view])
      open(kind)
      await tick()
      expect(get(filterStore)).toEqual([filter(kind)])
    } else {
      open(kind, { ...ordinary, fragment: 'details' })
      await tick()
      expect(get(location).query?.filterViewId).toBe(kind)
    }

    const historyLength = history.length
    viewQueries.get('tracker')?.(kind === 'inaccessible' ? [{ ...view, users: [], sharable: false }] : [])
    await tick()

    expect(get(location).query).toEqual({ mode: 'list' })
    expect(window.location.search).toBe('?mode=list')
    expect(window.location.hash).toBe(kind === 'deleted' ? '' : '#details')
    expect(history.length).toBe(historyLength)
    expect(get(filterStore)).toEqual([filter('ordinary')])

    updateFilter(filter('edited'))
    expect(localStorage.getItem(ordinaryKey)).toBe(JSON.stringify([filter('edited')]))
  }
)

test('drops a delayed viewlet response when switching to an unavailable view', async () => {
  const viewlet = Promise.withResolvers<undefined>()
  findOne.mockReturnValueOnce(viewlet.promise)
  viewQueries.get('tracker')?.([savedView('slow', { viewletId: 'viewlet' as NonNullable<FilteredView['viewletId']> })])
  open('slow')
  await tick()
  expect(findOne).toHaveBeenCalledTimes(1)

  open('missing')
  await tick()
  viewlet.resolve(undefined)
  await tick()

  expect(get(location).query).toEqual({ mode: 'list' })
  expect(get(filterStore)).toEqual([filter('ordinary')])
})

test('ignores a previous application query after a new saved view is chosen', async () => {
  const other: Location = { path: ['workbench', 'workspace', 'other', 'issues'] }
  open('missing')
  await tick()
  saved.$set({ alias: 'other' })
  open('new', other)
  await tick()

  viewQueries.get('tracker')?.([])
  await tick()
  expect(get(location).query?.filterViewId).toBe('new')

  viewQueries.get('other')?.([savedView('new', { attachedTo: 'other', location: other })])
  await tick()
  expect(get(location).query?.filterViewId).toBe('new')
  expect(get(filterStore)).toEqual([filter('new')])
})
