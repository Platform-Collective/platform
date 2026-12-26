/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import core, {
  SortingOrder,
  type Class,
  type Doc,
  type DocumentQuery,
  type FindOptions,
  type Ref
} from '@hcengineering/core'
import task from '@hcengineering/task'
import type { ViewOptions } from '@hcengineering/view'
import { deepEqual } from 'fast-equals'
import { tick } from 'svelte'
import { writable } from 'svelte/store'
import List from '../components/list/List.svelte'

jest.mock('@hcengineering/presentation', () => ({
  createQuery: () => createLiveQuery(),
  getClient: () => ({
    getHierarchy: () => ({ findAttribute: () => undefined, isDerived: () => false }),
    getModel: () => ({ findAllSync: () => [] })
  }),
  reduceCalls: (callback: unknown) => callback
}))
jest.mock('../status', () => ({
  statusStore: jest.requireActual<typeof import('svelte/store')>('svelte/store').readable({ ready: true, array: [] })
}))
jest.mock('../utils', () => ({ buildConfigLookup: () => ({}) }))
jest.mock('../viewOptions', () => ({
  getResultOptions: async (options: FindOptions<Doc> | undefined) => options,
  getResultQuery: async (hierarchy: unknown, query: DocumentQuery<Doc>) => query
}))
jest.mock('../components/list/ListCategories.svelte', () => ({ __esModule: true, default: undefined }))

const SPACE = 'project' as Doc['space']
const DOCUMENTS: Doc[] = Array.from({ length: 1002 }, (_, index) => ({
  _id: `issue-${index}` as Ref<Doc>,
  _class: task.class.Task,
  space: SPACE,
  modifiedOn: index,
  modifiedBy: core.account.System
}))

let resolveWorkflow: (() => void) | undefined
let slowResults: number

function createLiveQuery (): {
  query: (
    _class: Ref<Class<Doc>>,
    query: DocumentQuery<Doc>,
    callback: (docs: Doc[]) => void,
    options?: FindOptions<Doc>
  ) => boolean
  unsubscribe: () => void
} {
  let request: unknown
  return {
    query (_class, query, callback, options) {
      // LiveQuery retains its subscription and does not deliver another result for an equivalent request.
      const next = { _class, query, callback: callback.toString(), options }
      if (deepEqual(next, request)) return false
      request = next
      if (_class === task.class.Project || _class === task.class.TaskType) {
        resolveWorkflow = () => callback([])
      } else {
        void Promise.resolve().then(() => {
          if (options?.limit === undefined) slowResults++
          callback(DOCUMENTS.slice(0, options?.limit ?? DOCUMENTS.length))
        })
      }
      return true
    },
    unsubscribe () {
      request = undefined
    }
  }
}

let list: List | undefined

beforeEach(() => {
  resolveWorkflow = undefined
  slowResults = 0
})

afterEach(() => {
  list?.$destroy()
  list = undefined
})

it.each([
  { scope: 'all projects', space: undefined, groupBy: [] },
  { scope: 'all projects', space: undefined, groupBy: ['status'] },
  { scope: 'one project', space: SPACE, groupBy: [] },
  { scope: 'one project', space: SPACE, groupBy: ['status'] }
])('keeps all matches when changing sort in $scope with groupBy=$groupBy', async ({ space, groupBy }) => {
  const viewOptions: ViewOptions = { groupBy, orderBy: ['modifiedOn', SortingOrder.Descending] }
  list = new List({
    target: document.createElement('div'),
    props: {
      _class: task.class.Task,
      space,
      config: [],
      configurations: undefined,
      viewOptions,
      listProvider: {
        update: jest.fn(),
        current: () => undefined,
        updateFocus: jest.fn(),
        updateSelection: jest.fn(),
        docs: () => [],
        selection: writable<Doc[]>([])
      }
    }
  })
  let content: Doc[] = []
  list.$on('content', (event: CustomEvent<Doc[]>) => {
    content = event.detail
  })
  await tick()
  await tick()
  expect(content).toEqual(DOCUMENTS)
  expect(slowResults).toBe(1)

  list.$set({ viewOptions: { ...viewOptions, orderBy: ['status', SortingOrder.Ascending] } })
  await tick()
  const pendingContent = content
  if (resolveWorkflow === undefined) throw new Error('Expected the status sort to request workflow data')
  resolveWorkflow()
  await tick()
  const statusContent = content

  list.$set({ viewOptions })
  await tick()
  expect([pendingContent.length, statusContent.length, content.length]).toEqual([1002, 1002, 1002])
  expect(content).toEqual(DOCUMENTS)
  expect(slowResults).toBe(1)
})
