/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { get, type Writable } from 'svelte/store'
import type * as Store from 'svelte/store'
import type * as SvelteModule from 'svelte'
import type * as FastEquals from 'fast-equals'
import type * as PlatformModule from '@hcengineering/platform'
import type * as ViewResources from '@hcengineering/view-resources'
import { tick } from 'svelte'
import IssuesViewComponent from '../IssuesView.svelte'
import KanbanViewComponent from '../KanbanView.svelte'

type Query = Record<string, unknown>

interface TestFilter {
  key: { key: string }
}

interface Options {
  limit?: number
  total?: boolean
}

type Rows = Array<{ _id: string }> & { total: number }

interface Request {
  query: Query
  options: Options
  publish: (result: Rows) => void
}

interface TestState {
  /** Number of issues that match a query. */
  matches: (query: Query) => number
  /** Whether the server answers a requested total. */
  answersTotal: boolean
  /** Answers of the server that are still on their way. */
  pending: Array<{ request: Request, deliver: () => void }>
}

// Like the live query of the presentation package, the substitute subscribes the last request of a microtask,
// rejects an identical request and ignores the late answer of a subscription it has replaced. Its server cuts the
// rows at the limit and reports a total only on request.
jest.mock('@hcengineering/presentation', () => {
  const { deepEqual } = jest.requireActual<typeof FastEquals>('fast-equals')
  const { onDestroy } = jest.requireActual<typeof SvelteModule>('svelte')
  const state: TestState = { matches: () => 0, answersTotal: true, pending: [] }
  const answer = ({ query, options }: Request): Rows => {
    const count = state.matches(query)
    const rows = Array.from({ length: Math.min(count, options.limit ?? count) }, (_, index) => ({
      _id: `issue-${index}`
    }))
    return Object.assign(rows, { total: options.total === true && state.answersTotal ? count : -1 })
  }
  const createQuery = (): unknown => {
    let latest: Request | undefined
    onDestroy(() => {
      latest = undefined
    })
    return {
      query: (_class: string, query: Query, publish: Request['publish'], options: Options = {}): boolean => {
        if (latest !== undefined && deepEqual([query, options], [latest.query, latest.options])) return false
        const request: Request = { query, options, publish }
        latest = request
        queueMicrotask(() => {
          if (latest !== request) return
          state.pending.push({
            request,
            deliver: () => {
              if (latest === request) publish(answer(request))
            }
          })
        })
        return true
      }
    }
  }
  return {
    __state: state,
    createQuery,
    getClient: () => ({ getHierarchy: () => ({ getAttribute: () => undefined }) }),
    isUiWriteBlocked: () => false,
    ActionContext: {}
  }
})

// The count comes from the real store with its owner token. The rest of the package only draws the board.
jest.mock('@hcengineering/view-resources', () => {
  const { readable, writable } = jest.requireActual<typeof Store>('svelte/store')
  const stores = jest.requireActual<typeof ViewResources>('../../../../../view-resources/src/stores')
  const empty = jest.requireActual<{ default: unknown }>('./KanbanLoadingStub.svelte').default
  return {
    FilterBar: empty,
    InlineFilterChips: empty,
    SpaceHeader: jest.requireActual<{ default: unknown }>('./KanbanHeaderStub.svelte').default,
    filterStore: writable<TestFilter[]>([]),
    rawSearchTextStore: stores.rawSearchTextStore,
    resetResultCount: stores.resetResultCount,
    searchHighlightEnabledStore: stores.searchHighlightEnabledStore,
    shouldShowSearchEmptyState: () => false,
    viewOptionStore: readable({}),
    claimResultCountOwner: stores.claimResultCountOwner,
    releaseResultCountOwner: stores.releaseResultCountOwner,
    setResultCount: stores.setResultCount,
    resultIssueCountStore: stores.resultIssueCountStore,
    noCategory: '#no_category',
    CollectionGroupQuery: class {
      update (): void {}
    },
    ListSelectionProvider: class {
      selection = readable([])
      update (): void {}
    },
    getCategoryQueryNoLookup: (query: Query) => query,
    getCategoryQueryNoLookupOptions: () => ({}),
    getCategoryQueryProjection: () => ({}),
    getKanbanQueryOptions: () => ({ categories: {}, cards: {} }),
    getPresenter: async () => undefined,
    groupBy: () => ({}),
    focusStore: readable({}),
    restrictionStore: readable({ readonly: false }),
    statusStore: readable({ byId: new Map() })
  }
})
jest.mock('@hcengineering/task-resources', () => {
  const { readable } = jest.requireActual<typeof Store>('svelte/store')
  return {
    getTaskKanbanResultQuery: async (_hierarchy: unknown, query: Query) => query,
    typeStore: readable(new Map()),
    // The columns stay in loading state: the count must not depend on them.
    updateTaskKanbanCategories: async () => await new Promise(() => {})
  }
})
jest.mock('@hcengineering/ui', () => {
  const { readable } = jest.requireActual<typeof Store>('svelte/store')
  return {
    Label: jest.requireActual<{ default: unknown }>('./KanbanCountLabelStub.svelte').default,
    Loading: jest.requireActual<{ default: unknown }>('./KanbanLoadingStub.svelte').default,
    defaultBackground: () => '',
    themeStore: readable({ dark: false }),
    viewportStore: readable({ compact: false, layoutWidth: 0 })
  }
})
jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual<typeof PlatformModule>('@hcengineering/platform'),
  __esModule: true,
  getResource: async () => jest.requireActual<typeof Store>('svelte/store').readable({})
}))
jest.mock('@hcengineering/analytics', () => ({
  Analytics: {
    handleError: (error: Error) => {
      throw error
    }
  }
}))
jest.mock('@hcengineering/contact', () => ({ __esModule: true, default: { store: { Permissions: '' } } }))
jest.mock('@hcengineering/tracker', () => ({
  IssuesGrouping: { Status: 'status', Component: 'component', Milestone: 'milestone' },
  IssuesOrdering: { Manual: 'rank' },
  TrackerEvents: { IssuePlusButtonClicked: 'add-issue' }
}))
jest.mock('@hcengineering/attachment-resources', () => ({}))
jest.mock('@hcengineering/chunter-resources', () => ({}))
jest.mock('@hcengineering/kanban', () => ({}))
jest.mock('@hcengineering/notification', () => ({ __esModule: true, default: {} }))
jest.mock('@hcengineering/tags', () => ({ __esModule: true, default: {} }))
jest.mock('@hcengineering/task', () => ({}))
jest.mock('@hcengineering/view', () => ({ __esModule: true, default: {} }))
jest.mock('../../../plugin', () => ({
  __esModule: true,
  default: {
    class: { Issue: 'Issue' },
    project: { DefaultProject: 'DefaultProject' },
    viewlet: { Kanban: 'board', Gantt: 'gantt', Calendar: 'calendar' },
    string: { FilterIssueCount: 'Issues found' }
  }
}))
jest.mock('../../../utils', () => ({
  activeProjects: jest.requireActual<typeof Store>('svelte/store').readable(new Map())
}))
jest.mock('../../CreateIssue.svelte', () => ({}))
jest.mock('../../gantt/GanttToolbarBar.svelte', () => ({}))
jest.mock('../../SearchEmptyState.svelte', () => ({}))
jest.mock('../../components/ComponentEditor.svelte', () => ({}))
jest.mock('../../milestones/MilestoneEditor.svelte', () => ({}))
jest.mock('../AssigneeEditor.svelte', () => ({}))
jest.mock('../DueDatePresenter.svelte', () => ({}))
jest.mock('../IssuePresenter.svelte', () => ({}))
jest.mock('../LabelGroupPresenter.svelte', () => ({}))
jest.mock('../ParentNamesPresenter.svelte', () => ({}))
jest.mock('../PriorityEditor.svelte', () => ({}))
jest.mock('../StatusEditor.svelte', () => ({}))
jest.mock('../edit/SubIssuesSelector.svelte', () => ({}))
jest.mock('../timereport/EstimationEditor.svelte', () => ({}))

interface MountedBoard {
  $set: (props: { query: Query }) => void
  $destroy: () => void
}

type Board = new (options: { target: HTMLElement, props: object }) => MountedBoard

const state = jest.requireMock<{ __state: TestState }>('@hcengineering/presentation').__state
const { resultIssueCountStore } = jest.requireMock<typeof ViewResources>('@hcengineering/view-resources')
const { filterStore } = jest.requireMock<{ filterStore: Writable<TestFilter[]> }>('@hcengineering/view-resources')
let board: MountedBoard | undefined
let issuesView: MountedBoard | undefined

async function flush (): Promise<void> {
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}

/** Delivers the answers under way, the limited query of the count included. */
function deliver (answers = state.pending.splice(0)): void {
  expect(answers.some(({ request }) => request.options.limit === 1000)).toBe(true)
  for (const answer of answers) answer.deliver()
}

async function open (query: Query): Promise<void> {
  board = new (KanbanViewComponent as unknown as Board)({
    target: document.body,
    props: { query, viewOptions: { groupBy: ['status'], orderBy: ['rank', 1] }, viewlet: {}, config: [] }
  })
  await flush()
}

beforeEach(() => {
  state.matches = () => 0
  state.answersTotal = true
  state.pending = []
  filterStore.set([])
})

afterEach(() => {
  board?.$destroy()
  board = undefined
  issuesView?.$destroy()
  issuesView = undefined
})

describe('result count of the board', () => {
  it('reports every match when the board loads fewer rows', async () => {
    state.matches = () => 1250
    await open({ space: 'project' })
    expect(get(resultIssueCountStore)).toBe(-1)
    deliver()
    expect(get(resultIssueCountStore)).toBe(1250)
  })

  it('reports the loaded rows when the server gives no total', async () => {
    state.matches = () => 12
    state.answersTotal = false
    await open({ space: 'project' })
    deliver()
    expect(get(resultIssueCountStore)).toBe(12)
  })

  it('reports zero for a search without a match', async () => {
    await open({ space: 'project' })
    deliver()
    expect(get(resultIssueCountStore)).toBe(0)
  })

  it('keeps the count of the current filter when an older answer arrives late', async () => {
    state.matches = (query) => (query.priority === 1 ? 1100 : 1250)
    await open({ space: 'project' })
    const older = state.pending.splice(0)
    board?.$set({ query: { space: 'project', priority: 1 } })
    await flush()
    deliver()
    expect(get(resultIssueCountStore)).toBe(1100)
    deliver(older)
    expect(get(resultIssueCountStore)).toBe(1100)
  })
})

it('shows the full match count beside the active issue board filters', async () => {
  filterStore.set([{ key: { key: 'priority' } }])
  issuesView = new (IssuesViewComponent as unknown as Board)({ target: document.body, props: {} })
  await tick()
  expect(document.querySelector('[role="status"]')?.textContent?.trim() ?? '').toBe('')

  state.matches = () => 1250
  await open({ priority: 1 })
  deliver()
  await tick()
  expect(document.querySelector('[role="status"]')?.textContent?.trim()).toBe('Issues found: 1250')

  filterStore.set([])
  await tick()
  expect(document.querySelector('[role="status"]')).toBeNull()
})
