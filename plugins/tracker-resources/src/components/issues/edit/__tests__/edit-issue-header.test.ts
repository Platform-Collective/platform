/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { tick } from 'svelte'
import type { Issue } from '@hcengineering/tracker'
import SubIssueSelector from '../SubIssueSelector.svelte'

interface TestIssue {
  _id: string
  attachedTo: string
  parents: Array<{ parentId: string }>
  identifier: string
  title: string
  status: string
  space: string
}

interface IssueQuery {
  _id?: string | { $in: string[] }
  attachedTo?: string
}

interface QueryRegistration {
  _class: unknown
  query: IssueQuery
  callback: (result: TestIssue[]) => void
  options?: unknown
  active: boolean
}

const noParent = 'NoParent'
const issues = new Map<string, TestIssue>()
const queryRegistrations = new Set<QueryRegistration>()
let deferParentQueries = false
const mockNavigate = jest.fn()
const mockIssueLinkFragmentProvider = jest.fn()
const mockFindOne = jest.fn()

jest.mock(
  '@hcengineering/presentation',
  () => ({
    createQuery: () => {
      let registration: QueryRegistration | undefined
      return {
        query: (
          _class: unknown,
          query: IssueQuery,
          callback: (result: TestIssue[]) => void,
          options?: unknown
        ): boolean => {
          if (
            registration !== undefined &&
            registration.active &&
            registration._class === _class &&
            JSON.stringify(registration.query) === JSON.stringify(query) &&
            registration.callback.toString() === callback.toString() &&
            JSON.stringify(registration.options) === JSON.stringify(options)
          ) {
            return false
          }
          if (registration !== undefined) {
            registration.active = false
          }
          registration = { _class, query, callback, options, active: true }
          queryRegistrations.add(registration)
          if (query._id === undefined || !deferParentQueries) {
            callback(findIssues(query))
          }
          return true
        },
        unsubscribe: jest.fn(() => {
          if (registration !== undefined) {
            registration.active = false
            registration = undefined
          }
        })
      }
    },
    getClient: () => ({
      findAll: async () => [],
      findOne: mockFindOne
    })
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/ui',
  () => ({
    Icon: jest.requireActual('./Empty.svelte').default,
    IconDetails: 'IconDetails',
    IconForward: 'IconForward',
    SelectPopup: jest.requireActual('./Empty.svelte').default,
    Spinner: jest.requireActual('./Empty.svelte').default,
    closeTooltip: jest.fn(),
    getPlatformColorDef: jest.fn(),
    navigate: (...args: unknown[]) => mockNavigate(...args),
    themeStore: {
      subscribe: (publish: (value: { dark: boolean }) => void) => {
        publish({ dark: false })
        return () => {}
      }
    },
    tooltip: () => ({ destroy: jest.fn() })
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/core',
  () => ({
    default: { class: { StatusCategory: 'core:class:StatusCategory' } },
    SortingOrder: { Descending: -1 },
    toIdMap: (docs: TestIssue[]) => new Map(docs.map((doc) => [doc._id, doc]))
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/task',
  () => ({
    default: { statusCategory: { UnStarted: 'task:statusCategory:UnStarted' } }
  }),
  { virtual: true }
)

jest.mock(
  '@hcengineering/view-resources',
  () => ({
    statusStore: {
      subscribe: (publish: (value: { byId: Map<string, never> }) => void) => {
        publish({ byId: new Map<string, never>() })
        return () => {}
      }
    }
  }),
  { virtual: true }
)

jest.mock('../../../../issues', () => ({
  issueLinkFragmentProvider: (...args: unknown[]) => mockIssueLinkFragmentProvider(...args)
}))

jest.mock('../../../../utils', () => ({ listIssueStatusOrder: [] }))

jest.mock('../../../../plugin', () => ({
  default: {
    class: { Issue: 'tracker:class:Issue' },
    ids: { NoParent: 'NoParent' },
    string: { OpenParent: 'Open parent' }
  }
}))

jest.mock('../../IssueStatusIcon.svelte', () => jest.requireActual('./Empty.svelte'))

function matchesId (query: IssueQuery, id: string): boolean {
  if (query._id === undefined) return true
  return typeof query._id === 'string' ? query._id === id : query._id.$in.includes(id)
}

function findIssues (query: IssueQuery): TestIssue[] {
  return Array.from(issues.values()).filter(
    (issue) =>
      matchesId(query, issue._id) &&
      (query.attachedTo === undefined || issue.attachedTo === query.attachedTo)
  )
}

function emitLiveQueries (): void {
  const registrations = Array.from(queryRegistrations)
  for (const registration of registrations) {
    if (registration.active) {
      registration.callback(findIssues(registration.query))
    }
  }
}

function makeIssue (id: string, ...parents: string[]): TestIssue {
  return {
    _id: id,
    attachedTo: parents[0] ?? noParent,
    parents: parents.map((parentId) => ({ parentId })),
    identifier: `ISSUE-${id.toUpperCase()}`,
    title: `Issue ${id.toUpperCase()}`,
    status: 'status',
    space: 'project'
  }
}

async function settle (): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  await tick()
}

function findParent (target: HTMLElement, identifier: string): HTMLElement {
  const parent = Array.from(target.querySelectorAll<HTMLElement>('.parent-issue')).find((element) =>
    element.textContent?.includes(identifier)
  )
  if (parent === undefined) throw new Error(`Missing parent link ${identifier}`)
  return parent
}

function parentQueries (): QueryRegistration[] {
  return Array.from(queryRegistrations).filter((registration) => registration.query._id !== undefined)
}

function parentTexts (target: HTMLElement): string[] {
  return Array.from(target.querySelectorAll('.parent-issue'), (element) => element.textContent?.trim() ?? '')
}

beforeEach(() => {
  jest.clearAllMocks()
  mockFindOne.mockReset()
  queryRegistrations.clear()
  deferParentQueries = false
  issues.clear()
  issues.set('a', makeIssue('a'))
  issues.set('b', makeIssue('b', 'a'))
  issues.set('c', makeIssue('c', 'b', 'a'))
  mockFindOne.mockImplementation(async (_class: unknown, query: { _id: string }) => issues.get(query._id))
  mockIssueLinkFragmentProvider.mockImplementation(async (issue: TestIssue) => ({ path: [issue._id] }))
})

test('opens the direct parent and keeps every ancestor reachable from a three-level sub-issue', async () => {
  const target = document.createElement('div')
  const child = issues.get('c')
  if (child === undefined) throw new Error('Missing child fixture')
  const selector = new SubIssueSelector({ target, props: { issue: child as unknown as Issue } })
  await settle()

  findParent(target, 'ISSUE-B').click()
  await settle()
  expect(mockIssueLinkFragmentProvider).toHaveBeenLastCalledWith(issues.get('b'))
  expect(mockNavigate).toHaveBeenLastCalledWith({ path: ['b'] })

  findParent(target, 'ISSUE-A').click()
  await settle()
  expect(mockIssueLinkFragmentProvider).toHaveBeenLastCalledWith(issues.get('a'))
  expect(mockNavigate).toHaveBeenLastCalledWith({ path: ['a'] })

  selector.$destroy()
})

test('keeps only the direct parent when ancestor navigation is disabled', async () => {
  const target = document.createElement('div')
  const child = issues.get('c')
  if (child === undefined) throw new Error('Missing child fixture')
  const selector = new SubIssueSelector({
    target,
    props: { issue: child as unknown as Issue, showAncestors: false }
  })
  await settle()

  findParent(target, 'ISSUE-B').click()
  await settle()
  expect(mockIssueLinkFragmentProvider).toHaveBeenLastCalledWith(issues.get('b'))
  expect(mockNavigate).toHaveBeenLastCalledWith({ path: ['b'] })
  const parentLinks = Array.from(target.querySelectorAll('.parent-issue'))
  expect(parentLinks).toHaveLength(1)
  expect(parentLinks[0].textContent).toContain('ISSUE-B')

  selector.$destroy()
})

test('loads every ancestor with one query and keeps it when the open issue changes', async () => {
  const target = document.createElement('div')
  const child = issues.get('c')
  if (child === undefined) throw new Error('Missing child fixture')
  const selector = new SubIssueSelector({ target, props: { issue: child as unknown as Issue } })
  await settle()

  selector.$set({ issue: { ...child, title: 'Renamed C' } as unknown as Issue })
  await settle()

  expect(parentTexts(target)).toEqual(['ISSUE-A Issue A', 'ISSUE-B Issue B'])
  expect(parentQueries().map((registration) => registration.query)).toEqual([{ _id: { $in: ['b', 'a'] } }])
  expect(mockFindOne).not.toHaveBeenCalled()

  selector.$destroy()
})

test('updates the links when an ancestor is renamed or the parent is moved', async () => {
  const target = document.createElement('div')
  const child = issues.get('c')
  const parent = issues.get('b')
  const ancestor = issues.get('a')
  if (child === undefined || parent === undefined || ancestor === undefined) throw new Error('Missing issue fixture')
  const selector = new SubIssueSelector({ target, props: { issue: child as unknown as Issue } })
  await settle()

  issues.set('a', { ...ancestor, title: 'Renamed A' })
  emitLiveQueries()
  await settle()
  expect(parentTexts(target)).toEqual(['ISSUE-A Renamed A', 'ISSUE-B Issue B'])

  issues.set('d', makeIssue('d'))
  issues.set('b', { ...makeIssue('b', 'd'), title: 'Renamed B' })
  emitLiveQueries()
  selector.$set({ issue: makeIssue('c', 'b', 'd') as unknown as Issue })
  await settle()
  expect(parentTexts(target)).toEqual(['ISSUE-D Issue D', 'ISSUE-B Renamed B'])

  findParent(target, 'ISSUE-B').click()
  await settle()
  expect(mockIssueLinkFragmentProvider).toHaveBeenLastCalledWith(issues.get('b'))

  selector.$destroy()
})

test('leaves out an ancestor the user cannot read', async () => {
  issues.delete('a')
  const target = document.createElement('div')
  const child = issues.get('c')
  if (child === undefined) throw new Error('Missing child fixture')
  const selector = new SubIssueSelector({ target, props: { issue: child as unknown as Issue } })
  await settle()

  expect(parentTexts(target)).toEqual(['ISSUE-B Issue B'])
  expect(target.querySelector('.sub-issues')?.textContent).toContain('1')

  selector.$destroy()
})

test('shows only the new parent until the ancestor list follows a move', async () => {
  const target = document.createElement('div')
  const child = issues.get('c')
  if (child === undefined) throw new Error('Missing child fixture')
  const selector = new SubIssueSelector({ target, props: { issue: child as unknown as Issue } })
  await settle()
  const [oldQuery] = parentQueries()
  if (oldQuery === undefined) throw new Error('Missing parent query')

  issues.set('e', makeIssue('e'))
  issues.set('d', makeIssue('d', 'e'))
  deferParentQueries = true
  selector.$set({ issue: { ...child, attachedTo: 'd' } as unknown as Issue })
  await settle()
  oldQuery.callback(findIssues(oldQuery.query))
  await settle()
  expect(parentTexts(target)).toEqual([])

  emitLiveQueries()
  await settle()
  expect(parentTexts(target)).toEqual(['ISSUE-D Issue D'])

  selector.$set({ issue: makeIssue('c', 'd', 'e') as unknown as Issue })
  await settle()
  emitLiveQueries()
  await settle()
  expect(parentTexts(target)).toEqual(['ISSUE-E Issue E', 'ISSUE-D Issue D'])

  selector.$destroy()
})
