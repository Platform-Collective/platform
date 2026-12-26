/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import {
  SortingOrder,
  type Class,
  type Doc,
  type DocumentQuery,
  type FindOptions,
  type PersonId,
  type Ref,
  type Space
} from '@hcengineering/core'
import { deepEqual } from 'fast-equals'
import type * as SvelteStore from 'svelte/store'
interface MountedComponent {
  $destroy: () => void
  $on: (event: string, callback: (event: CustomEvent<unknown>) => void) => void
}

interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
  tick: () => Promise<void>
}

type ComponentConstructor = new (options: { target: HTMLElement, props: Record<string, unknown> }) => MountedComponent

const { dirname, resolve } = jest.requireActual<{
  dirname: (path: string) => string
  resolve: (...paths: string[]) => string
}>('node:path')
const { componentRuntime } = jest.requireActual<{
  componentRuntime: () => ComponentRuntime
}>('../../../../packages/ui/src/__test__/svelte-component')
const testPath = expect.getState().testPath
if (testPath === undefined) throw new Error('Missing test path')
const testDirectory = dirname(testPath)

// The keyboard of a grouped list: it moves through the rows in the order the list shows them, across the boundary of
// a page it has to load, and it tells whether the row that takes the focus is still on its way.

interface Row extends Doc {
  title: string
  status: string
  kind: string
  owner: string
}

interface QueryRequest {
  query: unknown
  options?: FindOptions<Doc>
  callback: (rows: Doc[]) => void
}

type Query = (_class: unknown, query: unknown, callback: (rows: Doc[]) => void, options?: FindOptions<Doc>) => boolean

interface Categories extends MountedComponent {
  /** Whether the list still loads the row that takes the focus. */
  select: (offset: 1 | -1 | 0, of?: Doc, direction?: 'vertical', noScroll?: boolean) => boolean | 'beyond'
}

const issue = 'fixture:class:Issue' as Ref<Class<Doc>>
const project = 'project' as Ref<Space>
const requests: QueryRequest[] = []
// With `false` a test answers the reads itself.
let answerNow = true
let documents: Row[] = []

function row (title: string, status: string, kind: string): Row {
  return {
    _id: title.toLowerCase().replaceAll(' ', '-') as Ref<Row>,
    _class: issue,
    space: project,
    modifiedOn: 0,
    modifiedBy: 'account' as PersonId,
    title,
    status,
    kind,
    owner: title.startsWith('Done') ? 'done' : 'open'
  }
}

/**
 * Issues in two groups, the newest first in each: a projection that was read without a sort order hands them over
 * like this, while the groups show their rows sorted by title.
 */
function issues (open: number, done: number): Row[] {
  const group = (status: string, count: number): Row[] =>
    Array.from(
      { length: count },
      (_, index): Row =>
        row(
          `${status === 'open' ? 'Issue' : 'Done'} ${String(index).padStart(2, '0')}`,
          status,
          // A second grouping key: the first 25 issues are of one kind, the others of another.
          index < 25 ? 'a' : 'b'
        )
    ).reverse()
  return [...group('open', open), ...group('done', done)]
}

/** What the database answers: the rows of the query, sorted and cut as the options ask. */
function serve (request: QueryRequest): Doc[] {
  const query = request.query as Partial<DocumentQuery<Row>>
  const byIds = query._id !== undefined
  const ids = new Set(((query._id as unknown as { $in?: string[] } | undefined)?.$in ?? []).map(String))
  const conditions = Object.entries(query).filter(([key, value]) => key !== '_id' && value !== undefined)
  const rows = documents.filter(
    (doc) =>
      (!byIds || ids.has(String(doc._id))) &&
      conditions.every(([key, value]) => {
        const actual: unknown = Reflect.get(doc, key)
        return value === null ? actual == null : actual === value
      })
  )
  const sort = request.options?.sort as unknown as Record<string, SortingOrder> | undefined
  const key = Object.keys(sort ?? {})[0]
  if (key !== undefined) {
    const sign = sort?.[key] === SortingOrder.Descending ? -1 : 1
    rows.sort((a, b) => sign * String(Reflect.get(a, key)).localeCompare(String(Reflect.get(b, key))))
  }
  return request.options?.limit === undefined ? rows : rows.slice(0, request.options.limit)
}

/** A live query that keeps its request until an equal one replaces it, as the real one does. */
function createQuery (): { query: Query, unsubscribe: () => void, retry: () => Promise<void> } {
  let current: { query: unknown, options: unknown } | undefined
  const query: Query = (_class, documentQuery, callback, options): boolean => {
    const next = { query: documentQuery, options }
    if (deepEqual(next, current)) return false
    current = next
    const request = { query: documentQuery, options, callback }
    requests.push(request)
    if (answerNow) {
      queueMicrotask(() => {
        if (current === next) callback(serve(request))
      })
    }
    return true
  }
  return {
    query,
    unsubscribe: (): void => {
      current = undefined
    },
    retry: async () => {}
  }
}

const runtime = componentRuntime()
runtime.modules.set('@hcengineering/core', jest.requireActual('@hcengineering/core'))
runtime.modules.set('@hcengineering/platform', jest.requireActual('@hcengineering/platform'))
runtime.modules.set('@hcengineering/view', {})
runtime.modules.set('fast-equals', { deepEqual })
const { readable, writable } = runtime.evaluate(
  "export { readable, writable } from 'svelte/store'",
  resolve(testDirectory, 'list-keyboard-stores.ts')
) as typeof SvelteStore
runtime.modules.set('@hcengineering/presentation', {
  getClient: () => ({ getHierarchy: (): { getAncestors: () => unknown[] } => ({ getAncestors: () => [] }) }),
  reduceCalls: (fn: unknown) => fn,
  createQuery
})
runtime.modules.set('@hcengineering/analytics', { Analytics: { handleEvent: () => {}, handleError: () => {} } })
runtime.modules.set('@hcengineering/task', { makeRank: () => 'rank' })
// The nested levels show the header of a group, which takes its colors and popup from the UI kit.
runtime.modules.set('../../selection', { focusStore: readable({}), selectionLimit: 100 })
runtime.modules.set('../../actions', { showMenu: () => {} })
runtime.modules.set('../../utils', {
  buildModel: async (): Promise<unknown[]> => [],
  concatCategories: (first: unknown[], second: unknown[]): unknown[] => [...first, ...second],
  fixedWidthStore: writable<Record<string, number>>({}),
  getAdditionalHeader: (): unknown[] => [],
  // The groups in the order the projection lists their values.
  getCategories: async (
    _client: unknown,
    _class: unknown,
    _space: unknown,
    docs: Doc[],
    groupByKey: string
  ): Promise<Array<string | undefined>> =>
    groupByKey === '#no_category' ? [undefined] : [...new Set(docs.map((doc) => String(Reflect.get(doc, groupByKey))))],
  getGroupByValues: (groups: Record<string, Doc[]>, category: string | undefined): Doc[] =>
    groups[String(category)] ?? [],
  getPresenter: async (): Promise<undefined> => undefined,
  groupBy: (docs: Doc[], groupByKey: string): Record<string, Doc[]> => {
    const groups: Record<string, Doc[]> = {}
    for (const doc of docs) (groups[String(Reflect.get(doc, groupByKey))] ??= []).push(doc)
    return groups
  }
})
runtime.modules.set('../../viewOptions', {
  noCategory: '#no_category',
  getResultOptions: async (options: unknown): Promise<unknown> => options,
  getResultQuery: async (_hierarchy: unknown, query: unknown): Promise<unknown> => query,
  CategoryQuery: { remove: (): void => {} }
})

const { evaluate: compileFixture } = runtime
const stub = (source: string, name: string): unknown => compileFixture(source, `${name}.stub.svelte`).default
runtime.modules.set('@hcengineering/ui', {
  default: { string: { MoreActions: 'ui:string:MoreActions' } },
  ExpandCollapse: stub(
    `<script>export let isExpanded = true</script>
    {#if isExpanded}<div class="expandcollapse-content"><slot /></div>{/if}`,
    'expand'
  ),
  Label: stub('<script>export let label = undefined</script>{label}', 'label'),
  Loading: stub('<span>Loading</span>', 'loading'),
  Scroller: stub('<div class="scroller"><slot /></div>', 'scroller'),
  mouseAttractor: (fn: unknown) => fn
})
runtime.modules.set('./ListHeader.svelte', {
  default: stub(
    `<script>
       import { createEventDispatcher } from 'svelte'
       export let collapsed = false
       const dispatch = createEventDispatcher()
     </script>
     <button type="button" data-collapsed={collapsed ? 'true' : undefined} on:click={() => dispatch('collapse')}>
       Toggle group
     </button>`,
    'list-header'
  )
})
runtime.modules.set('./ListItem.svelte', {
  default: stub('<script>export let docObject</script><div class="list-row">{docObject.title}</div>', 'list-item')
})

const components = resolve(testDirectory, '../components/list')
// The real groups: the list hands the keyboard over to them.
runtime.modules.set('./ListCategory.svelte', runtime.load(resolve(components, 'ListCategory.svelte')))
const ListCategories = runtime.load(resolve(components, 'ListCategories.svelte')).default as ComponentConstructor

const focused: string[] = []
const mounted: Categories[] = []

function open (rows: Row[], groupBy: string[] = ['status']): Categories {
  documents = rows
  const component = new ListCategories({
    target: document.body,
    props: {
      docs: rows,
      _class: issue,
      config: [],
      viewOptions: { groupBy, orderBy: ['title', 1] },
      level: 0,
      resultQuery: {},
      // The list is sorted by title; the projection above hands its documents over unsorted.
      resultOptions: { sort: { title: SortingOrder.Ascending } },
      groupPersistKey: '',
      lookup: {},
      selectedObjectIds: [],
      disableHeader: true,
      limiter: {
        add: async (run: () => Promise<void>): Promise<void> => {
          await run()
        }
      },
      listProvider: { selection: writable<Doc[]>([]) }
    }
  }) as Categories
  component.$on('row-focus', (event) => {
    focused.push(String((event.detail as Row)._id))
  })
  mounted.push(component)
  return component
}

async function settle (): Promise<void> {
  // A read answers in a microtask, and every step of the chain needs a few more until its change is flushed.
  for (let round = 0; round < 6; round++) {
    for (let index = 0; index < 8; index++) await Promise.resolve()
    await runtime.tick()
  }
}

async function expandGroups (): Promise<void> {
  for (let depth = 0; depth < 3; depth++) {
    await settle()
    document.querySelectorAll<HTMLButtonElement>('button[data-collapsed="true"]').forEach((group) => {
      group.click()
    })
  }
  await settle()
}

/** The titles of the rows in the order the list shows them. */
const shown = (): string[] => Array.from(document.querySelectorAll('.list-row')).map((row) => row.textContent ?? '')

const titled = (title: string): Row => {
  const row = documents.find((doc) => doc.title === title)
  if (row === undefined) throw new Error(`Missing ${title}`)
  return row
}

/** Presses a key from a row and lets the list load what it needs: the row that took the focus. */
async function press (list: Categories, offset: 1 | -1, from?: Doc): Promise<Row | undefined> {
  focused.length = 0
  list.select(offset, from, 'vertical', true)
  await settle()
  const id = focused.at(-1)
  return id === undefined ? undefined : documents.find((doc) => doc._id === id)
}

beforeEach(() => {
  requests.length = 0
  answerNow = true
  focused.length = 0
})

function close (): void {
  for (const component of mounted.splice(0)) component.$destroy()
  document.body.innerHTML = ''
}

afterEach(close)

describe('keyboard order of a sorted and grouped list', () => {
  it('moves down and up in the order the groups show their rows', async () => {
    const list = open(issues(30, 4))
    try {
      await settle()
      // The projection lists the newest issue first; the group shows its sorted first page.
      expect(shown().slice(0, 3)).toEqual(['Issue 00', 'Issue 01', 'Issue 02'])
      expect(shown()).toHaveLength(24)

      const down: string[] = []
      let row = await press(list, 1)
      while (row !== undefined && down.length <= documents.length) {
        down.push(row.title)
        row = await press(list, 1, row)
      }
      // Every row of both groups, across the page the list had to load for the keyboard.
      expect(down).toHaveLength(34)
      expect(down).toEqual(shown())

      const up: string[] = []
      row = await press(list, -1, titled('Done 03'))
      while (row !== undefined && up.length <= documents.length) {
        up.push(row.title)
        row = await press(list, -1, row)
      }
      expect(up).toEqual([...down].reverse().slice(1))
    } finally {
      close()
    }
  })
})

describe('keyboard at the end of a loaded page', () => {
  it('keeps a repeating key in its group until the next page arrives', async () => {
    answerNow = false
    const list = open(issues(30, 4))
    try {
      await settle()
      expect(requests).toHaveLength(2)
      for (const request of requests) request.callback(serve(request))
      await settle()
      expect(shown()).toHaveLength(24)

      // The focus reaches the last loaded row of the first group through the list, as it does with the keyboard.
      list.select(1, titled('Issue 18'), 'vertical', true)
      const edge = titled('Issue 19')
      focused.length = 0
      // The key repeats while the page loads.
      list.select(1, edge, 'vertical', true)
      list.select(1, edge, 'vertical', true)
      await settle()
      // No row of the next group takes the focus, and one read serves the page.
      expect(focused).toEqual([])
      expect(requests.filter((request) => request.options?.limit === 70)).toHaveLength(1)

      await settle()
      const page = requests.at(-1)
      if (page === undefined) throw new Error('Missing page read')
      page.callback(serve(page))
      await settle()
      expect(focused).toEqual([String(titled('Issue 20')._id)])
    } finally {
      close()
    }
  })
})

describe.each([
  ['two', ['status', 'kind']],
  ['three', ['status', 'owner', 'kind']]
])('keyboard of a list grouped on %s levels', (_name, groups) => {
  it('moves from the last subgroup of a group to the next group and tells what loads', async () => {
    // The open issues form a subgroup of 5 and one of 25; the done issues form one subgroup.
    const list = open(issues(30, 4), groups)
    try {
      await expandGroups()
      expect(shown().slice(0, 2)).toEqual(['Issue 25', 'Issue 26'])
      expect(shown()).toHaveLength(29)

      // The last subgroup of a group hands the step to the next group of the list: nothing loads there.
      expect(list.select(1, titled('Issue 29'), 'vertical', true)).toBe(false)
      expect(focused.at(-1)).toBe(String(titled('Issue 00')._id))
      // The focus is on the last loaded row of the subgroup; the row after it comes with its next page.
      list.select(1, titled('Issue 18'), 'vertical', true)
      expect(list.select(1, titled('Issue 19'), 'vertical', true)).toBe(true)
      await settle()
      expect(focused.at(-1)).toBe(String(titled('Issue 20')._id))
      // The last subgroup of the last group ends the list: the step leaves nothing to wait for.
      expect(list.select(1, titled('Issue 24'), 'vertical', true)).toBe(false)
      expect(focused.at(-1)).toBe(String(titled('Done 00')._id))
      expect(list.select(1, titled('Done 03'), 'vertical', true)).toBe(false)

      const down: string[] = []
      let row = await press(list, 1)
      while (row !== undefined && down.length <= documents.length) {
        down.push(row.title)
        row = await press(list, 1, row)
      }
      expect(down).toHaveLength(34)
      expect(down).toEqual(shown())
    } finally {
      close()
    }
  })
})

it('continues out of three nested groups when the last page comes back short', async () => {
  const list = open(issues(25, 4), ['status', 'owner', 'kind'])
  await expandGroups()
  expect(shown()).toHaveLength(24)
  answerNow = false

  expect(list.select(1, titled('Issue 19'), 'vertical', true)).toBe(true)
  await settle()
  expect(requests.at(-1)?.options?.limit).toBe(70)
  const page = requests.at(-1)
  if (page === undefined) throw new Error('Missing page read')
  page.callback(serve(page).slice(0, 20))
  await settle()

  expect(focused.at(-1)).toBe(titled('Done 00')._id)
})

it('loads the next page of an ungrouped list', async () => {
  const list = open(issues(55, 0), [])
  await settle()
  expect(shown()).toHaveLength(50)

  expect(list.select(1, titled('Issue 49'), 'vertical', true)).toBe(true)
  await settle()

  expect(focused.at(-1)).toBe(titled('Issue 50')._id)
})
