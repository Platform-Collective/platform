/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import core, {
  mergeQueries,
  RateLimiter,
  SortingOrder,
  type AnyAttribute,
  type Class,
  type Doc,
  type DocumentQuery,
  type FindOptions,
  type Hierarchy,
  type Ref,
  type SortingRules,
  type Status,
  type StatusCategory
} from '@hcengineering/core'
import task, { type ProjectType, type TaskType } from '@hcengineering/task'
import { resolve } from 'node:path'

const { componentRuntime } = require('../../../../packages/ui/src/__test__/svelte-component') as {
  componentRuntime: () => {
    evaluate: (source: string, filename: string) => Record<string, unknown>
    load: (filename: string) => Record<string, unknown>
    modules: Map<string, unknown>
    tick: () => Promise<void>
  }
}

interface MountedList {
  $destroy: () => void
  $set: (props: Record<string, unknown>) => void
}

type ListConstructor = new (options: { target: HTMLElement, props: Record<string, unknown> }) => MountedList

interface RecordedQuery {
  query: DocumentQuery<Doc>
  options?: FindOptions<Doc>
}

const ISSUE_CLASS = 'tracker:class:Issue' as Ref<Class<Doc>>
const STATUS_CLASS = 'tracker:class:IssueStatus' as Ref<Class<Status>>
const PROJECT_ID = 'tracker:space:Project' as Ref<Doc>
const listFilename = resolve(__dirname, '../../../view-resources/src/components/list/List.svelte')
const category = { _id: 'category:Started' as Ref<StatusCategory>, order: 1 }

function status (id: string): Status {
  return {
    _id: id as Ref<Status>,
    _class: STATUS_CLASS,
    space: core.space.Model,
    modifiedOn: 0,
    modifiedBy: core.account.System,
    ofAttribute: 'tracker:attribute:IssueStatus' as Ref<AnyAttribute>,
    name: id,
    category: category._id
  }
}

function projectStatus (id: string, taskType: string): ProjectType['statuses'][number] {
  return { _id: id as Ref<Status>, taskType: taskType as Ref<TaskType> }
}

function rankedIds (options: FindOptions<Doc>): Array<Ref<Status>> {
  const rules = options.sort?.status as SortingRules<Ref<Status>>
  return [...rules.cases].sort((a, b) => Number(a.index) - Number(b.index)).map((it) => it.query as Ref<Status>)
}

async function flush (runtime: { tick: () => Promise<void> }): Promise<void> {
  for (let index = 0; index < 5; index++) {
    await Promise.resolve()
    await runtime.tick()
  }
}

function mountList (projectStatuses?: ProjectType['statuses']): {
  component: MountedList
  documentQueries: RecordedQuery[]
  target: HTMLElement
  tick: () => Promise<void>
} {
  const runtime = componentRuntime()
  const statuses = [status('B'), status('C'), status('A')]
  const documentQueries: RecordedQuery[] = []
  const model = { findAllSync: jest.fn(() => [category]) }
  const statusAttribute = {
    type: { _class: core.class.RefTo, to: STATUS_CLASS }
  } as unknown as AnyAttribute
  const hierarchy = {
    as: jest.fn(() => ({})),
    findAttribute: jest.fn(() => statusAttribute),
    getClass: jest.fn(() => ({})),
    isDerived: jest.fn(
      (value: unknown, base: unknown) => value === base || (value === STATUS_CLASS && base === core.class.Status)
    )
  } as unknown as Hierarchy
  const client = {
    getHierarchy: () => hierarchy,
    getModel: () => model
  }

  function createQuery (): {
    query: (
      _class: Ref<Class<Doc>>,
      query: DocumentQuery<Doc>,
      onResult: (result: unknown[]) => void,
      options?: FindOptions<Doc>
    ) => boolean
    unsubscribe: jest.Mock
  } {
    let signature: string | undefined
    return {
      query: (_class, query, onResult, options) => {
        const nextSignature = JSON.stringify([_class, query, options, onResult.toString()])
        if (nextSignature === signature) return false
        signature = nextSignature
        if (_class === ISSUE_CLASS) documentQueries.push({ query, options })
        queueMicrotask(() => {
          if (signature !== nextSignature) return
          if (_class === task.class.Project) {
            onResult([
              {
                $lookup: projectStatuses === undefined ? undefined : { type: { statuses: projectStatuses } }
              }
            ])
          } else {
            onResult([])
          }
        })
        return true
      },
      unsubscribe: jest.fn(() => {
        signature = undefined
      })
    }
  }

  const listCategories = runtime.evaluate(
    '<script>export let resultOptions; export let dragItem;</script><div class="list-categories">{JSON.stringify(resultOptions)}</div>',
    resolve(__dirname, 'ListCategoriesStub.svelte')
  ).default
  runtime.modules.set('@hcengineering/core', { default: core, mergeQueries, RateLimiter, SortingOrder })
  runtime.modules.set('@hcengineering/platform', {})
  runtime.modules.set('@hcengineering/presentation', {
    createQuery,
    getClient: () => client,
    reduceCalls: (fn: unknown) => fn
  })
  runtime.modules.set('@hcengineering/task', { default: task })
  runtime.modules.set('@hcengineering/ui', {})
  runtime.modules.set('@hcengineering/view', { default: { mixin: { SortFuncs: 'SortFuncs' } } })
  const source = resolve(listFilename, '..')
  runtime.modules.set(resolve(source, '../../selection'), {})
  runtime.modules.set(resolve(source, '../../status'), {
    statusStore: {
      subscribe: (run: (value: { array: Status[], ready: boolean }) => void) => {
        run({ array: statuses, ready: true })
        return jest.fn()
      }
    }
  })
  runtime.modules.set(resolve(source, '../../stores'), {
    claimResultCountOwner: jest.fn(),
    releaseResultCountOwner: jest.fn(),
    setResultCount: jest.fn()
  })
  runtime.modules.set(resolve(source, '../../utils'), {
    buildConfigLookup: (_hierarchy: unknown, _class: unknown, _config: unknown, lookup: unknown) => lookup ?? {}
  })
  runtime.modules.set(resolve(source, '../../viewOptions'), {
    getResultOptions: async (options: unknown) => await Promise.resolve(options),
    getResultQuery: async (_hierarchy: unknown, query: unknown) => await Promise.resolve(query)
  })
  runtime.modules.set(resolve(source, 'ListCategories.svelte'), { default: listCategories })
  runtime.modules.set(resolve(source, 'category-read-options'), { getCategoryReadOptions: () => ({}) })

  const List = runtime.load(listFilename).default as ListConstructor
  const target = document.createElement('div')
  document.body.append(target)
  const component = new List({
    target,
    props: {
      _class: ISSUE_CLASS,
      space: PROJECT_ID,
      query: {},
      config: [],
      configurations: undefined,
      listProvider: {},
      viewOptions: { orderBy: ['status', SortingOrder.Ascending], groupBy: [] }
    }
  })
  return { component, documentQueries, target, tick: runtime.tick }
}

function resultOptions (target: HTMLElement): FindOptions<Doc> {
  const content = target.querySelector('.list-categories')?.textContent
  if (content === undefined || content === null || content === '') throw new Error('List categories are not ready')
  return JSON.parse(content) as FindOptions<Doc>
}

describe('project list status sorting', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('keeps sorting ready through direction and filter changes in the same mounted list', async () => {
    const { component, documentQueries, target, tick } = mountList([
      projectStatus('A', 'task-type-1'),
      projectStatus('B', 'task-type-1')
    ])
    try {
      await flush({ tick })
      expect((resultOptions(target).sort?.status as SortingRules<Ref<Status>>).order).toBe(SortingOrder.Ascending)

      component.$set({ viewOptions: { orderBy: ['status', SortingOrder.Descending], groupBy: [] } })
      await flush({ tick })
      expect((resultOptions(target).sort?.status as SortingRules<Ref<Status>>).order).toBe(SortingOrder.Descending)

      component.$set({ query: { name: 'filtered' } })
      await flush({ tick })
      expect((resultOptions(target).sort?.status as SortingRules<Ref<Status>>).order).toBe(SortingOrder.Descending)
      expect(documentQueries.some((it) => it.query.name === 'filtered')).toBe(true)
    } finally {
      component.$destroy()
    }
  })

  it('keeps task type workflows separate when ranking their statuses', async () => {
    const { component, target, tick } = mountList([
      projectStatus('A', 'task-type-1'),
      projectStatus('B', 'task-type-1'),
      projectStatus('C', 'task-type-2')
    ])
    try {
      await flush({ tick })
      expect(rankedIds(resultOptions(target))).toEqual(['A', 'C', 'B'])
    } finally {
      component.$destroy()
    }
  })

  it('uses ordinary status sorting when the project type is unavailable', async () => {
    const { component, target, tick } = mountList()
    try {
      await flush({ tick })
      expect(resultOptions(target).sort).toEqual({ status: SortingOrder.Ascending })
    } finally {
      component.$destroy()
    }
  })
})
