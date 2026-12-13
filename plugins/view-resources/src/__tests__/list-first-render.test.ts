// SPDX-License-Identifier: EPL-2.0
import { SortingOrder, type Doc, type DocumentQuery, type FindOptions } from '@hcengineering/core'
import type { IntlString } from '@hcengineering/platform'
import type { AttributeModel, BuildModelKey } from '@hcengineering/view'
import { writable } from 'svelte/store'

import List from '../components/list/List.svelte'
import type { SelectionFocusProvider } from '../selection'
import type ListSlotStub from './fixtures/ListSlotStub.svelte'

interface Read {
  query: DocumentQuery<Doc>
  respond: (rows: Doc[]) => void
  options: FindOptions<Doc>
}

const reads: Read[] = []
const focusStore = writable({})
const listProvider = { selection: writable([]) } as unknown as SelectionFocusProvider

jest.mock('@hcengineering/core', () => ({
  __esModule: true,
  default: { class: { AttachedDoc: 'core:class:AttachedDoc' } },
  Hierarchy: { mixinOrClass: (doc: Doc) => doc._class },
  SortingOrder: { Ascending: 1 },
  RateLimiter: class {
    async add (run: () => Promise<void>): Promise<void> {
      await run()
    }
  },
  generateId: () => 'category-query',
  getObjectValue: (key: string, doc: Record<string, unknown>) => doc[key],
  mergeQueries: (left: DocumentQuery<Doc>, right: DocumentQuery<Doc>) => ({ ...left, ...right }),
  shouldShowArchived: () => false
}))
jest.mock('@hcengineering/platform', () => ({}), { virtual: true })
jest.mock('@hcengineering/analytics', () => ({}), { virtual: true })
jest.mock('@hcengineering/task', () => ({}), { virtual: true })
jest.mock(
  '@hcengineering/notification',
  () => ({
    __esModule: true,
    default: { component: { NotificationPresenter: 'notification' } }
  }),
  { virtual: true }
)
jest.mock(
  '@hcengineering/presentation',
  () => ({
    createQuery: () => ({
      query: (
        _class: Doc['_class'],
        query: DocumentQuery<Doc>,
        respond: Read['respond'],
        options: FindOptions<Doc>
      ) => {
        reads.push({ query, respond, options })
        return true
      },
      unsubscribe: jest.fn()
    }),
    getClient: () => ({
      getHierarchy: () => ({
        cast: (doc: Doc) => doc,
        isDerived: () => false,
        getAncestors: () => []
      })
    }),
    reduceCalls: <T> (run: T) => run
  }),
  { virtual: true }
)
jest.mock(
  '@hcengineering/ui',
  () => {
    const slot = jest.requireActual<{ default: typeof ListSlotStub }>('./fixtures/ListSlotStub.svelte').default
    return {
      __esModule: true,
      default: { string: { ShowMore: 'Show more' } },
      CheckBox: slot,
      Component: slot,
      ExpandCollapse: slot,
      IconCircles: slot,
      Label: slot,
      Loading: slot,
      Scroller: slot,
      get deviceOptionsStore () {
        return writable({ isMobile: false })
      },
      mouseAttractor: (action: () => void) => action,
      tooltip: () => ({})
    }
  },
  { virtual: true }
)

jest.mock('../actions', () => ({}))
jest.mock('../selection', () => ({
  get focusStore () {
    return focusStore
  }
}))
jest.mock('../stores', () => ({}))
jest.mock('../status', () => ({
  get statusStore () {
    return writable({ array: [] })
  }
}))
jest.mock('../plugin', () => ({ __esModule: true, default: { string: { Select: 'Select' } } }))
jest.mock('../viewOptions', () => ({
  CategoryQuery: { remove: jest.fn() },
  noCategory: 'none',
  getResultQuery: async () => ({}),
  getResultOptions: async (options: FindOptions<Doc> | undefined) => options
}))
jest.mock('../utils', () => ({
  buildConfigLookup: () => ({}),
  buildModel: async ({ keys }: { keys: string[] }) => keys.map(model),
  getAdditionalHeader: () => undefined,
  getCategories: async (_client: unknown, _class: Doc['_class'], _space: Doc['space'], docs: TestDoc[]) => [
    ...new Set(docs.map((doc) => doc.bucket))
  ],
  groupBy: (docs: TestDoc[]) =>
    Object.fromEntries(
      [...new Set(docs.map((doc) => doc.bucket))].map((bucket) => [bucket, docs.filter((doc) => doc.bucket === bucket)])
    ),
  getGroupByValues: (groups: Record<string, TestDoc[]>, bucket: string) => groups[bucket] ?? [],
  getPresenter: async () => undefined
}))
jest.mock('../components/list/sort-options', () => ({
  getListSortOptions: (_hierarchy: unknown, _class: Doc['_class'], options: FindOptions<Doc>) => options
}))
jest.mock('../components/list/sorting', () => ({ getListSorting: jest.fn() }))
jest.mock('../components/list/ListHeader.svelte', () => jest.requireActual('./fixtures/ListSlotStub.svelte'))
jest.mock('../components/list/GrowPresenter.svelte', () => jest.requireActual('./fixtures/ListSlotStub.svelte'))
jest.mock('../components/list/ListPresenter.svelte', () => jest.requireActual('./fixtures/ListPresenterStub.svelte'))

interface TestDoc extends Doc {
  bucket: string
}

const docClass = 'test:class:Issue' as Doc['_class']
const rows: TestDoc[] = ['first', 'second'].flatMap((bucket) =>
  Array.from({ length: 205 }, (_, i) => ({
    _id: `${bucket}-${i}` as TestDoc['_id'],
    _class: docClass,
    space: 'test:space:Space' as Doc['space'],
    modifiedOn: 0,
    modifiedBy: 'test:person:Owner' as Doc['modifiedBy'],
    bucket
  }))
)
const components: List[] = []

function model (key: string): AttributeModel {
  return {
    key,
    label: key as IntlString,
    _class: docClass,
    presenter: undefined as unknown as AttributeModel['presenter'],
    sortingKey: key,
    collectionAttr: false,
    isLookup: false,
    displayProps: { grow: key === 'title', compression: key === 'labels' }
  }
}

async function flush (): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

function render (config: Array<string | BuildModelKey> = ['title', 'labels']): { target: HTMLElement, list: List } {
  const target = document.createElement('div')
  const list = new List({
    target,
    props: {
      _class: docClass,
      config,
      configurations: undefined,
      listProvider,
      viewOptions: { groupBy: ['bucket'], orderBy: ['modifiedOn', SortingOrder.Ascending] }
    }
  })
  components.push(list)
  return { target, list }
}

function projection (): Read {
  const read = reads.findLast((read) => read.options.limit === 1000)
  if (read === undefined) throw new Error('No projection query')
  return read
}

function respondToGroup (bucket: string): void {
  const read = reads.findLast((entry) => entry.query.bucket === bucket)
  if (read === undefined) throw new Error(`No read for ${bucket}`)
  read.respond(rows.filter((doc) => doc.bucket === bucket).slice(0, read.options.limit))
}

beforeEach(() => {
  localStorage.clear()
  reads.length = 0
})

afterEach(() => {
  for (const component of components.splice(0)) component.$destroy()
})

test('only the first projection shows an initial loading indicator, including when it returns no matches', async () => {
  const { target, list } = render()
  await flush()

  expect(target.querySelector('.list-loading')).not.toBeNull()
  projection().respond([])
  await flush()
  expect(target.querySelector('.list-loading')).toBeNull()

  list.$set({ query: { bucket: 'second' } })
  await flush()
  expect(projection().query).toEqual({ bucket: 'second' })
  expect(target.querySelector('.list-loading')).toBeNull()
})

test('a fresh grouped list displays the first bounded page and respects saved folding', async () => {
  localStorage.setItem('list_collapsing_/__0_second', 'false')
  const { target } = render()
  await flush()
  projection().respond(rows)
  await flush()
  respondToGroup('first')
  respondToGroup('second')
  await flush()

  const groups = target.querySelectorAll('.category-container')
  expect(groups).toHaveLength(2)
  expect(groups[0]?.querySelectorAll('button')).toHaveLength(20)
  expect(groups[1]?.querySelectorAll('button')).toHaveLength(20)
  expect(reads.findLast((read) => read.query.bucket === 'first')?.options.limit).toBe(20)
  expect(reads.findLast((read) => read.query.bucket === 'second')?.options.limit).toBe(20)
})

test('a saved fold takes precedence over opening the first group', async () => {
  localStorage.setItem('list_collapsing_/__0_first', 'true')
  const { target } = render()
  await flush()
  projection().respond(rows)
  await flush()
  respondToGroup('first')
  await flush()

  expect(target.querySelector('.category-container')?.classList.contains('collapsed')).toBe(true)
  expect(target.querySelector('.category-container .antiList__row')).toBeNull()
})

test('changing the column model keeps the row and updates its presenters and compression width', async () => {
  localStorage.setItem('list_collapsing_/__0_first', 'false')
  const { target, list } = render()
  await flush()
  projection().respond(rows.slice(0, 1))
  await flush()
  respondToGroup('first')
  await flush()

  const row = target.querySelector('.antiList__row')
  const compression = row?.querySelector<HTMLElement>('.compression-bar')
  compression?.querySelector('button')?.click()
  await flush()
  expect(compression?.style.minWidth).toBe('42px')

  list.$set({ config: ['title', 'priority'] })
  await flush()

  expect(target.querySelector('.antiList__row')).toBe(row)
  expect(row?.textContent).toContain('priority')
  expect(row?.textContent).not.toContain('labels')
  expect(row?.querySelector<HTMLElement>('.compression-bar')?.style.minWidth).toBe('')
})
