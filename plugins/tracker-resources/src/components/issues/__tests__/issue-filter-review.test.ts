/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type * as Core from '@hcengineering/core'
import core, { RateLimiter, SortingOrder } from '@hcengineering/core'
import type { Class, Doc, DocumentQuery, FindOptions, Ref, Status } from '@hcengineering/core'
import type { Issue } from '@hcengineering/tracker'
import { resolvedLocationStore } from '@hcengineering/ui'
import { filterStore, resultIssueCountStore } from '@hcengineering/view-resources'
import type { SelectionFocusProvider } from '@hcengineering/view-resources'
import type { Filter, ViewOptions } from '@hcengineering/view'
import view from '@hcengineering/view'
import { tick } from 'svelte'
import type { ComponentConstructorOptions, SvelteComponent } from 'svelte'
import { get, writable } from 'svelte/store'
import type * as Store from 'svelte/store'

import IssuesView from '../IssuesView.svelte'

function projectionRow (id: string): Doc {
  return {
    _id: id as Ref<Doc>,
    _class: core.class.Doc,
    space: core.space.Space,
    modifiedBy: core.account.System,
    modifiedOn: 0
  }
}

const mockQueries: Array<DocumentQuery<Issue>> = []
const mockModeReads: Array<DocumentQuery<Doc>> = []
interface ProjectionRead {
  marker: string
  ready: (docs: Doc[]) => void
  failed: (error: Error) => void
}
const mockProjectionReads: ProjectionRead[] = []
interface GroupRead extends ProjectionRead {
  options: FindOptions<Doc>
}
const mockGroupReads: GroupRead[] = []
const mockStatusIds = ['open', 'won', 'lost', 'other'] as Array<Ref<Status>>
jest.mock('@hcengineering/presentation', () => {
  const component = jest.requireActual<{ default: unknown }>('./CalendarCountStub.svelte').default
  return {
    ComponentExtensions: component,
    addRefreshListener: () => () => {},
    reduceCalls: jest.requireActual<typeof Core>('@hcengineering/core').reduceCalls,
    getClient: () => ({
      getHierarchy: () => ({ isDerived: () => false, findAttribute: () => undefined, getAncestors: () => [] }),
      findAll: async (_class: string, query: DocumentQuery<Doc>) => {
        mockModeReads.push(query)
        return []
      }
    }),
    createQuery: () => {
      let last: string | undefined
      let active: (() => void) | undefined
      return {
        query: (
          _class: string,
          query: DocumentQuery<Issue>,
          ready: (docs: Doc[]) => void,
          options: FindOptions<Doc>,
          failed?: (error: Error) => void
        ) => {
          const key = JSON.stringify({ query, options })
          if (key === last) return false
          last = key
          active = () => {
            if (typeof query.marker === 'string' && query.marker.startsWith('projection-')) {
              mockProjectionReads.push({ marker: query.marker, ready, failed: (error) => failed?.(error) })
            } else if (typeof query.marker === 'string' && query.marker.startsWith('group-')) {
              mockGroupReads.push({ marker: query.marker, options, ready, failed: (error) => failed?.(error) })
            } else {
              mockQueries.push(query)
            }
          }
          active()
          return true
        },
        retry: async () => {
          active?.()
        },
        unsubscribe: () => {
          last = undefined
          active = undefined
        }
      }
    }
  }
})
jest.mock('@hcengineering/ui', () => {
  const component = jest.requireActual<{ default: unknown }>('./CalendarCountStub.svelte').default
  const container = jest.requireActual<{ default: unknown }>('./ListCategoryContainerStub.svelte').default
  const { writable, readable } = jest.requireActual<typeof Store>('svelte/store')
  return {
    __esModule: true,
    default: { string: { ShowMore: 'ShowMore' } },
    Button: jest.requireActual<{ default: unknown }>('./ListCategoryButtonStub.svelte').default,
    Label: jest.requireActual<{ default: unknown }>('./ListCategoryLabelStub.svelte').default,
    ExpandCollapse: container,
    Scroller: container,
    Loading: component,
    SelectPopup: component,
    ModeSelector: component,
    SearchInputAdvanced: component,
    mouseAttractor: (callback: () => void) => callback,
    panelstore: readable({}),
    deviceOptionsStore: readable({ firstDayOfWeek: 1, size: 'xs' }),
    resolvedLocationStore: writable({ path: [], query: {} }),
    themeStore: readable({ language: 'en' })
  }
})
jest.mock('@hcengineering/view-resources', () => {
  const component = jest.requireActual<{ default: unknown }>('./CalendarCountStub.svelte').default
  const { writable, readable } = jest.requireActual<typeof Store>('svelte/store')
  const count = writable(-1)
  const task = jest.requireActual<{ default: { statusCategory: { Won: string, Lost: string } } }>(
    '@hcengineering/task'
  ).default
  return {
    FilterBar: jest.requireActual<{ default: unknown }>('./IssueFilterBarStub.svelte').default,
    SpaceHeader: jest.requireActual<{ default: unknown }>('./IssueHeaderStub.svelte').default,
    FilterButton: component,
    InlineFilterChips: component,
    ViewletContentView: component,
    ViewletSettingButton: component,
    filterStore: writable([]),
    rawSearchTextStore: writable(''),
    resultIssueCountStore: count,
    resetResultCount: () => {
      count.set(-1)
    },
    searchHighlightEnabledStore: writable(true),
    shouldShowSearchEmptyState: () => false,
    statusStore: readable({
      array: [
        { _id: 'open', category: 'open' },
        { _id: 'won', category: task.statusCategory.Won },
        { _id: 'lost', category: task.statusCategory.Lost },
        { _id: 'other', category: 'open' }
      ]
    }),
    viewOptionStore: readable({}),
    watchIssueDueDay: () => () => {}
  }
})
jest.mock('../../../../../view-resources/src/components/list/ListCategories.svelte', () =>
  jest.requireActual('./ProjectionRowsStub.svelte')
)
jest.mock('../../../../../view-resources/src/components/list/ListHeader.svelte', () =>
  jest.requireActual('./CalendarCountStub.svelte')
)
jest.mock('../../../../../view-resources/src/components/list/ListItem.svelte', () =>
  jest.requireActual('./ProjectionRowsStub.svelte')
)
jest.mock('../../../../../view-resources/src/utils', () => ({
  buildConfigLookup: () => ({}),
  restrictionStore: jest.requireActual<typeof Store>('svelte/store').readable({ disableActions: false })
}))
jest.mock('../../../../../view-resources/src/viewOptions', () => ({
  getResultOptions: async () => ({}),
  getResultQuery: async () => ({})
}))
jest.mock('../../../../../view-resources/src/status', () => ({
  statusStore: jest.requireActual<typeof Store>('svelte/store').readable({ array: [] })
}))
jest.mock('../../CreateIssue.svelte', () => ({}))
jest.mock('../../gantt/GanttToolbarBar.svelte', () => ({}))
jest.mock('../../SearchEmptyState.svelte', () => ({}))
jest.mock('../DueDateRangePopup.svelte', () => ({}))
jest.mock('../../../plugin', () => ({
  __esModule: true,
  default: {
    class: { Issue: 'tracker:class:Issue' },
    icon: {},
    viewlet: { Gantt: 'Gantt', Calendar: 'Calendar' },
    extensions: {},
    string: {}
  }
}))

interface ListProps {
  _class: Ref<Class<Doc>>
  config: string[]
  viewOptions: ViewOptions
  query: DocumentQuery<Doc>
}

interface ComponentModule<Props extends object> {
  default: new (options: ComponentConstructorOptions<Props>) => SvelteComponent<Props>
}

const { default: ModeSelector } = jest.requireActual<ComponentModule<{ filter: Filter }>>(
  '../../../../../view-resources/src/components/filter/ModeSelector.svelte'
)
const { default: List } = jest.requireActual<ComponentModule<ListProps>>(
  '../../../../../view-resources/src/components/list/List.svelte'
)
const { default: ListCategory } = jest.requireActual<ComponentModule<Record<string, unknown>>>(
  '../../../../../view-resources/src/components/list/ListCategory.svelte'
)

beforeEach(() => {
  jest.useFakeTimers()
  mockQueries.length = 0
  mockModeReads.length = 0
  mockProjectionReads.length = 0
  mockGroupReads.length = 0
  resolvedLocationStore.set({ path: [], query: {} })
})

afterEach(() => {
  localStorage.removeItem('list_collapsing_/_group-pagination')
  jest.useRealTimers()
})

it.each(['overdue', 'overdueAndToday'])(
  'retains the selected status scope and drops completed records for %s',
  async (kind) => {
    resolvedLocationStore.set({ path: [], query: { issueDueRange: kind } })
    const target = document.createElement('div')
    const instance = new IssuesView({
      target,
      props: { query: { status: { $in: mockStatusIds.slice(0, 3) } } }
    })
    try {
      await tick()
      expect(target.querySelector('[data-settle]')?.getAttribute('data-status')).toBe(
        JSON.stringify({ $in: [mockStatusIds[0]] })
      )
    } finally {
      instance.$destroy()
    }
  }
)

it('counts a settled target without a viewlet reply, cancels superseded targets and preserves recovery', async () => {
  resolvedLocationStore.set({ path: [], query: { issueDueRange: 'today' } })
  const target = document.createElement('div')
  const instance = new IssuesView({ target, props: { query: { marker: 'old' } } })
  const settle = async (): Promise<void> => {
    await tick()
    const button = target.querySelector<HTMLButtonElement>('[data-settle]')
    if (button === null) throw new Error('Expected the mounted filter bar')
    button.dispatchEvent(new CustomEvent('click', { detail: get(filterStore) }))
    await tick()
  }
  try {
    await settle()
    jest.advanceTimersByTime(1000)
    instance.$set({ query: { marker: 'new' } })
    await settle()
    jest.advanceTimersByTime(500)
    await tick()
    expect(mockQueries).toHaveLength(0)
    jest.advanceTimersByTime(1000)
    await tick()
    expect(mockQueries.map(({ marker }) => marker)).toEqual(['new'])
    ;(resultIssueCountStore as Store.Writable<number>).set(2)
    await tick()
    expect(mockQueries.map(({ marker }) => marker)).toEqual(['new'])
  } finally {
    instance.$destroy()
  }
})

it('offers only invertible modes when editing a reloaded due-date exclusion', async () => {
  const filter = JSON.parse(
    JSON.stringify({
      key: { key: 'dueDate', _class: 'tracker:class:Issue' },
      excludeDateRange: true,
      mode: view.filter.FilterIssueDueToday,
      modes: [view.filter.FilterIssueDueToday, view.filter.FilterDateYesterday, view.filter.FilterDateM]
    })
  ) as Filter
  const instance = new ModeSelector({ target: document.createElement('div'), props: { filter } })
  try {
    await tick()
    expect(mockModeReads.at(-1)?._id).toEqual({ $in: [view.filter.FilterIssueDueToday] })
  } finally {
    instance.$destroy()
  }
})

it('retains rows after a refresh failure and clears them for a failed replacement', async () => {
  jest.useRealTimers()
  const flushProjection = async (): Promise<void> => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    await tick()
  }
  const target = document.createElement('div')
  const instance = new List({
    target,
    props: {
      _class: core.class.Doc,
      config: [],
      viewOptions: { groupBy: [], orderBy: ['_id', SortingOrder.Ascending] },
      query: { marker: 'projection-old' }
    }
  })
  const rows = (): string[] =>
    Array.from(target.querySelectorAll('[data-projected-row]'), (row) => row.textContent ?? '')
  const last = (marker: string): ProjectionRead => {
    const read = mockProjectionReads.filter((candidate) => candidate.marker === marker).at(-1)
    if (read === undefined) throw new Error(`Expected the ${marker} read`)
    return read
  }
  try {
    await flushProjection()
    last('projection-old').ready([projectionRow('old-row')])
    await tick()
    expect(rows()).toEqual(['old-row'])
    last('projection-old').failed(new Error('refresh failed'))
    await tick()
    expect(rows()).toEqual(['old-row'])
    expect(target.querySelector('[role="alert"]')).not.toBeNull()

    instance.$set({ query: { marker: 'projection-new' } })
    await flushProjection()
    last('projection-new').failed(new Error('replacement failed'))
    await tick()
    expect(rows()).toEqual([])
    expect(target.querySelector('[role="alert"]')).not.toBeNull()

    last('projection-new').ready([projectionRow('new-row')])
    await tick()
    expect(rows()).toEqual(['new-row'])
    expect(target.querySelector('[role="alert"]')).toBeNull()
  } finally {
    instance.$destroy()
  }
})

it('keeps confirmed group rows through a delayed expansion, failure and retry, then clears a replaced scope', async () => {
  jest.useRealTimers()
  localStorage.setItem('list_collapsing_/_group-pagination', 'false')
  const flushGroup = async (): Promise<void> => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    await tick()
  }
  const projectedRows = Array.from({ length: 25 }, (_, index) => projectionRow(`row-${index}`))
  const listProvider: SelectionFocusProvider = {
    update: () => {},
    current: () => undefined,
    updateFocus: () => {},
    updateSelection: () => {},
    docs: () => [],
    selection: writable([])
  }
  const target = document.createElement('div')
  const instance = new ListCategory({
    target,
    props: {
      category: 'open',
      headerComponent: undefined,
      singleCat: false,
      oneCat: true,
      lastCat: true,
      groupByKey: 'status',
      space: undefined,
      baseMenuClass: undefined,
      itemProj: projectedRows,
      docKeys: {},
      selectedObjectIds: [],
      itemModels: new Map([[core.class.Doc, []]]),
      extraHeaders: undefined,
      flatHeaders: false,
      disableHeader: true,
      props: {},
      level: 0,
      lookup: {},
      _class: core.class.Doc,
      config: [],
      configurations: undefined,
      configurationsVersion: 0,
      viewOptions: { groupBy: ['status'], orderBy: ['_id', SortingOrder.Ascending] },
      newObjectProps: () => ({}),
      dragItem: {},
      listDiv: document.createElement('div'),
      groupPersistKey: 'group-pagination',
      resultQuery: { marker: 'group-old' },
      resultOptions: {},
      parentCategories: 1,
      limiter: new RateLimiter(10),
      listProvider
    }
  })
  const rows = (): string[] =>
    Array.from(target.querySelectorAll('[data-projected-row]'), (row) => row.textContent ?? '')
  const last = (marker: string): GroupRead => {
    const read = mockGroupReads.filter((candidate) => candidate.marker === marker).at(-1)
    if (read === undefined) throw new Error(`Expected the ${marker} read`)
    return read
  }
  try {
    await flushGroup()
    last('group-old').ready(projectedRows.slice(0, 20))
    await tick()
    expect(rows()).toEqual(projectedRows.slice(0, 20).map((row) => row._id))

    const showMore = target.querySelector<HTMLElement>('.showMore')
    if (showMore === null) throw new Error('Expected Show more')
    showMore.click()
    await flushGroup()
    expect(last('group-old').options.limit).toBe(70)
    expect(rows()).toEqual(projectedRows.slice(0, 20).map((row) => row._id))

    last('group-old').failed(new Error('expansion failed'))
    await tick()
    expect(rows()).toEqual(projectedRows.slice(0, 20).map((row) => row._id))
    expect(target.querySelector('[role="alert"] [data-label]')?.textContent).toBe(view.string.ListMayBeOutdated)

    const retry = target.querySelector<HTMLButtonElement>('[role="alert"] [data-retry]')
    if (retry === null) throw new Error('Expected the group retry')
    retry.click()
    await flushGroup()
    expect(mockGroupReads.filter((read) => read.marker === 'group-old')).toHaveLength(3)
    last('group-old').ready(projectedRows)
    await tick()
    expect(rows()).toEqual(projectedRows.map((row) => row._id))
    expect(target.querySelector('[role="alert"]')).toBeNull()

    const previousRead = last('group-old')
    instance.$set({ resultQuery: { marker: 'group-new' } })
    await flushGroup()
    expect(rows()).toEqual([])
    previousRead.ready(projectedRows)
    await tick()
    expect(rows()).toEqual([])
    last('group-new').ready([projectionRow('new-row')])
    await tick()
    expect(rows()).toEqual(['new-row'])
  } finally {
    instance.$destroy()
  }
})
