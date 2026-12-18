/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { tick } from 'svelte'
import type { Issue } from '@hcengineering/tracker'
import SubIssueSelector from '../SubIssueSelector.svelte'

interface TestIssue {
  _id: string
  attachedTo: string
  identifier: string
  title: string
  status: string
  space: string
}

interface IssueQuery {
  _id?: string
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
const deferredParentQueryIds = new Set<string>()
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
          if (query._id === undefined || !deferredParentQueryIds.has(query._id)) {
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
    toIdMap: () => new Map()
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

function findIssues (query: IssueQuery): TestIssue[] {
  return Array.from(issues.values()).filter(
    (issue) =>
      (query._id === undefined || issue._id === query._id) &&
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

function makeIssue (id: string, attachedTo: string): TestIssue {
  return {
    _id: id,
    attachedTo,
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

function getParentQuery (id: string): QueryRegistration {
  const registration = Array.from(queryRegistrations).find(
    (candidate) => candidate.active && candidate.query._id === id
  )
  if (registration === undefined) throw new Error(`Missing parent query ${id}`)
  return registration
}

beforeEach(() => {
  jest.clearAllMocks()
  mockFindOne.mockReset()
  queryRegistrations.clear()
  deferredParentQueryIds.clear()
  issues.clear()
  issues.set('a', makeIssue('a', noParent))
  issues.set('b', makeIssue('b', 'a'))
  issues.set('c', makeIssue('c', 'b'))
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

test('updates the direct parent and rebuilds ancestors from a live query update', async () => {
  const target = document.createElement('div')
  const child = issues.get('c')
  const parent = issues.get('b')
  if (child === undefined || parent === undefined) throw new Error('Missing issue fixture')
  const selector = new SubIssueSelector({ target, props: { issue: child as unknown as Issue } })
  await settle()

  issues.set('d', makeIssue('d', noParent))
  issues.set('b', { ...parent, title: 'Renamed B', status: 'updated-status', attachedTo: 'd' })
  emitLiveQueries()
  await settle()

  const parentLinks = Array.from(target.querySelectorAll<HTMLElement>('.parent-issue'))
  expect(parentLinks).toHaveLength(2)
  expect(parentLinks[0].textContent).toContain('ISSUE-D')
  expect(parentLinks[1].textContent).toContain('ISSUE-B')
  expect(parentLinks[1].textContent).toContain('Renamed B')
  expect(target.textContent).not.toContain('ISSUE-A')

  parentLinks[1].click()
  await settle()
  expect(mockIssueLinkFragmentProvider).toHaveBeenLastCalledWith(
    expect.objectContaining({ _id: 'b', title: 'Renamed B', status: 'updated-status', attachedTo: 'd' })
  )
  expect(mockNavigate).toHaveBeenLastCalledWith({ path: ['b'] })

  selector.$destroy()
})

test('keeps the direct parent and sibling menu when loading a higher ancestor rejects', async () => {
  mockFindOne.mockImplementation(async (_class: unknown, query: { _id: string }) => {
    if (query._id === 'a') throw new Error('Failed to load ancestor')
    return issues.get(query._id)
  })
  const target = document.createElement('div')
  const child = issues.get('c')
  if (child === undefined) throw new Error('Missing child fixture')
  const selector = new SubIssueSelector({ target, props: { issue: child as unknown as Issue } })
  await settle()

  const parent = findParent(target, 'ISSUE-B')
  expect(target.querySelector('.sub-issues')?.textContent).toContain('1')

  parent.click()
  await settle()
  expect(mockIssueLinkFragmentProvider).toHaveBeenLastCalledWith(issues.get('b'))
  expect(mockNavigate).toHaveBeenLastCalledWith({ path: ['b'] })

  selector.$destroy()
})

test('does not restore the old parent while the replacement parent query is pending', async () => {
  let resolveA!: (issue: TestIssue | undefined) => void
  const pendingA = new Promise<TestIssue | undefined>((resolve) => {
    resolveA = resolve
  })
  mockFindOne.mockImplementation(async (_class: unknown, query: { _id: string }) => {
    if (query._id === 'a') return await pendingA
    return issues.get(query._id)
  })
  const target = document.createElement('div')
  const child = issues.get('c')
  if (child === undefined) throw new Error('Missing child fixture')
  const selector = new SubIssueSelector({ target, props: { issue: child as unknown as Issue } })
  await settle()
  expect(mockFindOne).toHaveBeenCalledWith(expect.anything(), { _id: 'a' })

  issues.set('d', makeIssue('d', noParent))
  const movedChild = { ...child, attachedTo: 'd' }
  issues.set('c', movedChild)
  deferredParentQueryIds.add('d')
  selector.$set({ issue: movedChild as unknown as Issue })
  await tick()

  const dQuery = getParentQuery('d')
  expect(mockFindOne).not.toHaveBeenCalledWith(expect.anything(), { _id: 'd' })

  resolveA(issues.get('a'))
  await settle()
  expect(target.textContent).not.toContain('ISSUE-B')

  dQuery.callback(findIssues(dQuery.query))
  await settle()
  expect(findParent(target, 'ISSUE-D')).toBeDefined()

  selector.$destroy()
})
