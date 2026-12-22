// SPDX-License-Identifier: EPL-2.0

import type { Person } from '@hcengineering/contact'
import core, { type Doc, type Ref, type TxOperations } from '@hcengineering/core'
import tracker, { type Issue, type Milestone, type Project } from '@hcengineering/tracker'
import * as utils from '../utils'

const { collectIssues, moveIssueToSpace } = utils

jest.mock('@hcengineering/presentation', () => ({
  createQuery: jest.fn(),
  getClient: jest.fn(),
  onClient: jest.fn()
}))
jest.mock('@hcengineering/task-resources', () => ({}))
jest.mock('@hcengineering/view-resources', () => ({}))
jest.mock('svelte/store', () => ({ derived: jest.fn(), writable: jest.fn() }))

const project = {
  _id: 'target',
  identifier: 'NEW',
  issueFieldRequirements: { assignee: true }
} as unknown as Project
const legacyProject = { ...project, issueFieldRequirements: undefined } as unknown as Project
const optionalProject = { ...project, issueFieldRequirements: { assignee: false } } as unknown as Project
const parent = {
  _id: 'parent',
  _class: tracker.class.Issue,
  space: 'source',
  assignee: 'employee',
  identifier: 'OLD-1',
  component: null,
  milestone: null
} as unknown as Issue
const child = {
  ...parent,
  _id: 'child',
  space: 'source',
  assignee: null,
  identifier: 'OLD-2'
} as unknown as Issue

function setup (attachments: Record<string, Doc[]> = {}): {
  client: TxOperations
  findAll: jest.Mock
  updateDoc: jest.Mock
  update: jest.Mock
  match: jest.Mock
  notMatch: jest.Mock
  apply: jest.Mock
  commit: jest.Mock
} {
  const attributes = new Map([['subIssues', { type: { _class: core.class.Collection, of: tracker.class.Issue } }]])
  const update = jest.fn().mockResolvedValue(undefined)
  const match = jest.fn()
  const notMatch = jest.fn()
  const commit = jest.fn().mockResolvedValue({ result: true })
  const updateDoc = jest.fn().mockResolvedValue({ object: { sequence: 1 } })
  const apply = jest.fn(() => ({ update, match, notMatch, commit }))
  const findAll = jest.fn(async (_class: unknown, query: { attachedTo?: Ref<Doc> }) =>
    query.attachedTo === undefined ? [] : (attachments[query.attachedTo] ?? [])
  )
  const client = {
    getHierarchy: () => ({
      isDerived: (value: unknown, target: unknown) =>
        target === core.class.Collection ? value === core.class.Collection : value === tracker.class.Issue,
      getAllAttributes: () => attributes
    }),
    findAll,
    findOne: jest.fn().mockResolvedValue(undefined),
    updateDoc,
    apply
  }
  return { client: client as unknown as TxOperations, findAll, updateDoc, update, match, notMatch, apply, commit }
}

describe('moveIssueToSpace assignment requirements', () => {
  it('rejects a move into an explicitly required project when a descendant has no assignee', async () => {
    const { client, updateDoc, update, apply, commit } = setup({ [parent._id]: [child] })

    await expect(moveIssueToSpace(client, [parent], project, new Map())).rejects.toMatchObject({
      status: { params: { issue: child.identifier } }
    })
    expect(updateDoc).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
    expect(apply).not.toHaveBeenCalled()
    expect(commit).not.toHaveBeenCalled()
  })

  it('accepts a move that supplies the missing assignee in its update', async () => {
    const { client, update, commit } = setup()
    const assignee = 'employee' as NonNullable<Issue['assignee']>
    const updates = new Map<Ref<Issue>, { assignee: NonNullable<Issue['assignee']> }>([[child._id, { assignee }]])

    await moveIssueToSpace(client, [child], project, updates)

    expect(update).toHaveBeenCalledWith(child, expect.objectContaining({ space: project._id, assignee }))
    expect(commit).toHaveBeenCalledTimes(1)
  })

  it('moves milestones into a project that requires an assignee without touching the dates', async () => {
    const assignedChild: Issue = { ...child, assignee: 'employee' as Ref<Person>, startDate: 1000, dueDate: 2000 }
    const { client, update, commit } = setup({ [parent._id]: [assignedChild] })
    const milestone = 'target-milestone' as Ref<Milestone>
    const updates = new Map<Ref<Issue>, { milestone: Ref<Milestone> | null }>([
      [parent._id, { milestone: null }],
      [assignedChild._id, { milestone }]
    ])

    await moveIssueToSpace(client, [parent], project, updates)

    expect(update).toHaveBeenCalledWith(parent, expect.objectContaining({ space: project._id, milestone: null }))
    expect(update).toHaveBeenCalledWith(assignedChild, expect.objectContaining({ space: project._id, milestone }))
    for (const [, operations] of update.mock.calls) {
      expect(operations).not.toHaveProperty('startDate')
      expect(operations).not.toHaveProperty('dueDate')
    }
    expect(commit).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['missing', legacyProject],
    ['false', optionalProject]
  ])(
    'allows unassigned descendants when the requirement is %s and guards concurrent activation',
    async (_setting, target) => {
      const { client, match, apply, update, commit } = setup({ [parent._id]: [child] })

      await moveIssueToSpace(client, [parent], target, new Map())

      expect(match).toHaveBeenCalledWith(tracker.class.Project, {
        _id: project._id,
        'issueFieldRequirements.assignee': { $ne: true }
      })
      expect(update).toHaveBeenCalledTimes(2)
      expect(apply).toHaveBeenCalledWith(project._id)
      expect(commit).toHaveBeenCalledTimes(1)
    }
  )

  it('reports a guarded commit failure with a localized status', async () => {
    const { client, apply, commit } = setup()
    commit.mockResolvedValue({ result: false })

    await expect(moveIssueToSpace(client, [child], optionalProject, new Map())).rejects.toMatchObject({
      status: { code: 'tracker:string:MoveIssuesFailed' }
    })
    expect(apply).toHaveBeenCalledWith(project._id)
  })

  it('validates and moves exactly the final snapshot when query results change', async () => {
    const { client, findAll, update, updateDoc, commit } = setup()
    const assignedChild: Issue = { ...child, assignee: 'employee' as Ref<Person> }
    let parentQueries = 0
    findAll.mockImplementation(async (_class: unknown, query: { attachedTo?: Ref<Doc> }) => {
      if (query.attachedTo === parent._id) {
        parentQueries++
        if (parentQueries === 1) return []
        if (parentQueries === 2) return [assignedChild]
        throw new Error('The writer must not query descendants again')
      }
      return []
    })

    expect(await collectIssues(client, [parent])).toEqual([parent])
    await moveIssueToSpace(client, [parent], project, new Map())

    expect(parentQueries).toBe(2)
    expect(updateDoc).toHaveBeenCalledTimes(2)
    expect(update.mock.calls.map(([doc]) => doc._id)).toEqual([assignedChild._id, parent._id])
    expect(commit).toHaveBeenCalledTimes(1)
  })

  it('collects cycles and overlapping roots only once', async () => {
    const assignedChild: Issue = { ...child, assignee: 'employee' as Ref<Person> }
    const { client, findAll, update, updateDoc, commit } = setup({
      [parent._id]: [assignedChild],
      [assignedChild._id]: [parent]
    })
    const queries = new Set<Ref<Doc>>()
    findAll.mockImplementation(async (_class: unknown, query: { attachedTo?: Ref<Doc> }) => {
      if (query.attachedTo === undefined) return []
      if (queries.has(query.attachedTo)) throw new Error('A document was traversed more than once')
      queries.add(query.attachedTo)
      return query.attachedTo === parent._id ? [assignedChild] : [parent]
    })

    await moveIssueToSpace(client, [parent, assignedChild], project, new Map())

    expect(queries).toEqual(new Set([parent._id, assignedChild._id]))
    expect(updateDoc).toHaveBeenCalledTimes(2)
    expect(update.mock.calls.map(([doc]) => doc._id)).toEqual([assignedChild._id, parent._id])
    expect(commit).toHaveBeenCalledTimes(1)
  })
})

describe('moveIssueToSpace concurrent changes', () => {
  const sourceMilestone = 'source-milestone' as Ref<Milestone>
  const targetMilestone = 'target-milestone' as Ref<Milestone>
  const root = { ...parent, milestone: sourceMilestone, modifiedOn: 1 } as unknown as Issue
  const sub = {
    ...child,
    assignee: 'employee',
    attachedTo: root._id,
    milestone: sourceMilestone,
    modifiedOn: 1
  } as unknown as Issue
  const target = { _id: targetMilestone, _class: tracker.class.Milestone, space: project._id } as any
  const collected = { documents: [sub, root], issues: [sub, root] }
  const updates = new Map<Ref<Issue>, { milestone: Ref<Milestone> }>([
    [root._id, { milestone: targetMilestone }],
    [sub._id, { milestone: targetMilestone }]
  ])

  function matches (doc: Doc, query: Record<string, any>): boolean {
    return Object.entries(query).every(([key, expected]) => {
      const value = (doc as unknown as Record<string, unknown>)[key] ?? null
      if (expected?.$in !== undefined) return expected.$in.includes(value)
      if (expected?.$nin !== undefined) return expected.$nin.includes(value) === false
      return value === (expected ?? null)
    })
  }

  /** Commit the move against the documents as they are stored at that moment. */
  function store (stored: Doc[]): ReturnType<typeof setup> {
    const context = setup()
    const found = ([_class, query]: any[]): boolean =>
      stored.some((doc) => doc._class === _class && matches(doc, query))
    context.commit.mockImplementation(async () => ({
      result:
        context.match.mock.calls.every((call) => found(call)) &&
        !context.notMatch.mock.calls.some((call) => found(call))
    }))
    return context
  }

  it('moves the collected issues without reading them again', async () => {
    const { client, findAll, update } = store([root, sub, target])

    await moveIssueToSpace(client, [root], project, updates, collected)

    expect(findAll).not.toHaveBeenCalled()
    expect(update.mock.calls.map(([doc]) => doc._id)).toEqual([sub._id, root._id])
  })

  it.each<[string, Doc[]]>([
    ['a sub-issue got another milestone', [root, { ...sub, milestone: 'other', modifiedOn: 2 } as unknown as Issue, target]],
    ['a sub-issue was edited', [root, { ...sub, modifiedOn: 2 }, target]],
    ['a sub-issue was added', [root, sub, { ...sub, _id: 'added' } as any, target]],
    ['an issue was removed', [root, target]],
    ['the target milestone was removed', [root, sub]],
    ['the target milestone belongs to another project', [root, sub, { ...target, space: 'other' }]]
  ])('rejects the move when %s', async (_name, stored) => {
    const { client } = store(stored)

    await expect(moveIssueToSpace(client, [root], project, updates, collected)).rejects.toMatchObject({
      status: { code: 'tracker:string:MoveIssuesFailed' }
    })
  })
})

describe('collectIssueMove', () => {
  it('returns the stored state of the selected issues', async () => {
    const { client, findAll } = setup()
    const stored = { ...parent, milestone: 'new-milestone' }
    findAll.mockImplementation(async (_class: unknown, query: { _id?: unknown }) =>
      query._id === undefined ? [] : [stored]
    )

    expect((await utils.collectIssueMove(client, [parent])).issues).toEqual([stored])
  })

  it.each([
    ['removed', []],
    ['moved', [{ ...parent, space: 'elsewhere' }]]
  ])('rejects a selected issue that was %s', async (_name, stored) => {
    const { client, findAll } = setup()
    findAll.mockResolvedValue(stored)

    await expect(utils.collectIssueMove(client, [parent])).rejects.toMatchObject({
      status: { code: 'tracker:string:MoveIssuesFailed' }
    })
  })
})
