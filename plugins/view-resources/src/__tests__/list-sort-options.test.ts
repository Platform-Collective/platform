// SPDX-License-Identifier: EPL-2.0

import core, {
  ClassifierKind,
  DOMAIN_MODEL,
  Hierarchy,
  ModelDb,
  SortingOrder,
  TxFactory,
  type Class,
  type Doc,
  type FindOptions,
  type Ref,
  type SortingRules,
  type Status,
  type StatusCategory
} from '@hcengineering/core'
import { type IntlString } from '@hcengineering/platform'
import { getListSortOptions, type StatusSortModel } from '../components/list/sort-options'

interface Issue extends Doc {
  status: Ref<Status>
}

const ISSUE_CLASS = 'tracker:class:Issue' as Ref<Class<Issue>>
const STATUS_CLASS = 'tracker:class:IssueStatus' as Ref<Class<Status>>
const OTHER_STATUS_CLASS = 'recruit:class:ApplicantStatus' as Ref<Class<Status>>
const txFactory = new TxFactory(core.account.System)

const BACKLOG = 'category:Backlog' as Ref<StatusCategory>
const UNSTARTED = 'category:Unstarted' as Ref<StatusCategory>
const STARTED = 'category:Started' as Ref<StatusCategory>
const WON = 'category:Won' as Ref<StatusCategory>

function createHierarchy (): Hierarchy {
  const hierarchy = new Hierarchy()
  for (const [_id, parent] of [
    [core.class.Obj, undefined],
    [core.class.Doc, core.class.Obj],
    [core.class.Class, core.class.Doc],
    [core.class.Attribute, core.class.Doc],
    [core.class.Type, core.class.Obj],
    [core.class.RefTo, core.class.Type],
    [core.class.Status, core.class.Doc],
    [STATUS_CLASS, core.class.Status],
    [OTHER_STATUS_CLASS, core.class.Status],
    [ISSUE_CLASS, core.class.Doc]
  ] as const) {
    hierarchy.tx(
      txFactory.createTxCreateDoc(
        core.class.Class,
        core.space.Model,
        { kind: ClassifierKind.CLASS, label: 'Class' as IntlString, extends: parent, domain: DOMAIN_MODEL },
        _id
      )
    )
  }
  hierarchy.tx(
    txFactory.createTxCreateDoc(core.class.Attribute, core.space.Model, {
      name: 'status',
      label: 'Status' as IntlString,
      attributeOf: ISSUE_CLASS,
      type: { _class: core.class.RefTo, to: STATUS_CLASS }
    })
  )
  return hierarchy
}

function status (
  _id: string,
  name: string,
  category?: Ref<StatusCategory>,
  _class: Ref<Class<Status>> = STATUS_CLASS
): Status {
  return {
    _id: _id as Ref<Status>,
    _class,
    space: core.space.Model,
    modifiedOn: 0,
    modifiedBy: core.account.System,
    ofAttribute: 'tracker:attribute:IssueStatus' as Ref<any>,
    name,
    category
  }
}

function category (_id: Ref<StatusCategory>, order: number): Pick<StatusCategory, '_id' | 'order'> {
  return { _id, order }
}

const categories = [category(WON, 4), category(STARTED, 3), category(BACKLOG, 1), category(UNSTARTED, 2)]

// Workflow order differs from both the status names and the status ids.
const todo = status('a-todo', 'Todo', UNSTARTED)
const backlog = status('z-backlog', 'Backlog', BACKLOG)
const review = status('b-review', 'Review', STARTED)
const progress = status('y-progress', 'In Progress', STARTED)
const done = status('c-done', 'Done', WON)

const singleWorkflow: StatusSortModel = {
  statuses: [todo, done, review, backlog, progress],
  categories,
  workflows: [[backlog._id, todo._id, progress._id, review._id, done._id]]
}
const workflowOrder = [backlog, todo, progress, review, done].map((it) => it._id)

function rankedIds (rules: SortingRules<any>): Array<Ref<Status>> {
  return [...rules.cases].sort((a, b) => Number(a.index) - Number(b.index)).map((it) => it.query as Ref<Status>)
}

describe('list status ordering', () => {
  let hierarchy: Hierarchy

  beforeEach(() => {
    hierarchy = createHierarchy()
  })

  it.each([SortingOrder.Ascending, SortingOrder.Descending])(
    'sorts status ids by workflow position with sorting rules in direction %s',
    (direction) => {
      const options: FindOptions<Issue> = {
        lookup: { space: core.class.Space },
        total: true,
        limit: 20,
        sort: { status: direction }
      }
      const result = getListSortOptions(hierarchy, ISSUE_CLASS, options, singleWorkflow)

      expect(result).toEqual({
        ...options,
        sort: {
          status: {
            order: direction,
            cases: workflowOrder.map((query, index) => ({ query, index })),
            default: workflowOrder.length
          }
        }
      })
      // No model lookup is needed: the database sorts by the status id itself.
      expect(Object.keys(result.sort ?? {})).toEqual(['status'])
      expect(result.lookup).toEqual({ space: core.class.Space })
      expect(options.sort).toEqual({ status: direction })
    }
  )

  it('orders statuses across several workflows by category, then position, then name and id', () => {
    const triage = status('d-triage', 'Triage', BACKLOG)
    const qa = status('e-qa', 'QA', STARTED)
    const blocked = status('x-blocked', 'Blocked', STARTED)
    const blockedTwin = status('w-blocked', 'Blocked', STARTED)
    const uncategorized = status('f-other', 'Other')
    const unused = status('g-unused', 'Archive', WON)
    const model: StatusSortModel = {
      statuses: [done, uncategorized, qa, todo, blocked, review, triage, unused, backlog, progress, blockedTwin],
      categories,
      workflows: [
        // First workflow: Review comes before In Progress.
        [triage._id, todo._id, review._id, progress._id, blockedTwin._id, done._id],
        // Second workflow: In Progress comes first, Review is later.
        [backlog._id, todo._id, progress._id, qa._id, blocked._id, review._id, done._id]
      ]
    }

    const result = getListSortOptions(hierarchy, ISSUE_CLASS, { sort: { status: SortingOrder.Ascending } }, model)
    const rules = result.sort?.status as SortingRules<Ref<Status>>

    expect(rankedIds(rules)).toEqual([
      // Backlog category: Backlog and Triage share position 0, so the name decides.
      backlog._id,
      triage._id,
      // Unstarted category.
      todo._id,
      // Started category: the lowest position in any workflow wins (In Progress 2, Review 2, QA 3,
      // both Blocked 4); equal positions fall back to the name, then to the status id.
      progress._id,
      review._id,
      qa._id,
      blockedTwin._id,
      blocked._id,
      // Won category: Done is in a workflow, Archive is not.
      done._id,
      unused._id,
      // Statuses without a category come last.
      uncategorized._id
    ])
    expect(rules.default).toBe(11)

    // The rule does not depend on the order in which statuses, categories or workflows are supplied.
    const reversed: StatusSortModel = {
      statuses: [...model.statuses].reverse(),
      categories: [...model.categories].reverse(),
      workflows: [...model.workflows].reverse()
    }
    expect(getListSortOptions(hierarchy, ISSUE_CLASS, { sort: { status: SortingOrder.Ascending } }, reversed)).toEqual(
      result
    )
  })

  it('ranks only statuses of the referenced status class', () => {
    const applicantStatus = status('h-applicant', 'Applied', BACKLOG, OTHER_STATUS_CLASS)
    const model: StatusSortModel = {
      ...singleWorkflow,
      statuses: [...singleWorkflow.statuses, applicantStatus],
      workflows: [[applicantStatus._id], ...singleWorkflow.workflows]
    }
    const result = getListSortOptions(hierarchy, ISSUE_CLASS, { sort: { status: SortingOrder.Ascending } }, model)
    expect(rankedIds(result.sort?.status as SortingRules<Ref<Status>>)).toEqual(workflowOrder)
  })

  it('leaves the status order unchanged when no statuses are known yet', () => {
    const options: FindOptions<Issue> = { sort: { status: SortingOrder.Ascending } }
    expect(getListSortOptions(hierarchy, ISSUE_CLASS, options, { statuses: [], categories, workflows: [] })).toBe(
      options
    )
    expect(getListSortOptions(hierarchy, ISSUE_CLASS, options)).toBe(options)
  })

  it('preserves an existing nested status lookup', () => {
    const options: FindOptions<Issue> = {
      lookup: { status: [STATUS_CLASS, { category: core.class.StatusCategory }] },
      sort: { status: SortingOrder.Ascending }
    }
    const result = getListSortOptions(hierarchy, ISSUE_CLASS, options, singleWorkflow)
    expect(result.lookup).toEqual(options.lookup)
    expect(rankedIds(result.sort?.status as SortingRules<Ref<Status>>)).toEqual(workflowOrder)
  })

  it('preserves other ordering keys and query options', () => {
    const options: FindOptions<Issue> = {
      lookup: { space: core.class.Space },
      showArchived: true,
      sort: { modifiedOn: SortingOrder.Descending }
    }
    expect(getListSortOptions(hierarchy, ISSUE_CLASS, options, singleWorkflow)).toBe(options)
    expect(getListSortOptions(hierarchy, ISSUE_CLASS, {}, singleWorkflow)).toEqual({})
  })

  it('preserves sort-key precedence when ranking status', () => {
    const options: FindOptions<Issue> = {
      sort: { createdOn: SortingOrder.Descending, status: SortingOrder.Ascending, modifiedOn: SortingOrder.Ascending }
    }
    const result = getListSortOptions(hierarchy, ISSUE_CLASS, options, singleWorkflow)
    expect(Object.keys(result.sort ?? {})).toEqual(['createdOn', 'status', 'modifiedOn'])
    expect(result.sort?.createdOn).toBe(SortingOrder.Descending)
    expect(rankedIds(result.sort?.status as SortingRules<Ref<Status>>)).toEqual(workflowOrder)
    expect(result.sort?.modifiedOn).toBe(SortingOrder.Ascending)
    expect(options.sort?.status).toBe(SortingOrder.Ascending)
  })

  it('preserves custom sorting rules from the list', () => {
    const options: FindOptions<Issue> = {
      sort: {
        status: { order: SortingOrder.Ascending, cases: [{ query: 'done' as Ref<Status>, index: 1 }], default: 0 }
      }
    }
    expect(getListSortOptions(hierarchy, ISSUE_CLASS, options, singleWorkflow)).toBe(options)
  })

  it('preserves priority sorting rules resolved by the list', () => {
    const options: FindOptions<Issue> = {
      sort: {
        priority: {
          order: SortingOrder.Ascending,
          cases: [1, 2, 3, 4, 0].map((query, index) => ({ query, index: index + 1 }))
        }
      }
    }
    expect(getListSortOptions(hierarchy, ISSUE_CLASS, options, singleWorkflow)).toBe(options)
  })

  it('leaves non-reference status fields unchanged', () => {
    jest.spyOn(hierarchy, 'findAttribute').mockReturnValue({
      ...hierarchy.getAttribute(ISSUE_CLASS, 'status'),
      type: { _class: core.class.TypeString, label: 'String' as IntlString }
    })
    const options: FindOptions<Issue> = { sort: { status: SortingOrder.Descending } }
    expect(getListSortOptions(hierarchy, ISSUE_CLASS, options, singleWorkflow)).toBe(options)
  })

  it('leaves the order unchanged when the status attribute is missing', () => {
    jest.spyOn(hierarchy, 'findAttribute').mockReturnValue(undefined)
    const options: FindOptions<Issue> = { sort: { status: SortingOrder.Ascending } }
    expect(getListSortOptions(hierarchy, ISSUE_CLASS, options, singleWorkflow)).toBe(options)
  })

  it('does not rank references to classes outside the Status hierarchy', () => {
    jest.spyOn(hierarchy, 'isDerived').mockReturnValue(false)
    const options: FindOptions<Issue> = { sort: { status: SortingOrder.Ascending } }
    expect(getListSortOptions(hierarchy, ISSUE_CLASS, options, singleWorkflow)).toBe(options)
  })

  it.each([SortingOrder.Ascending, SortingOrder.Descending])(
    'orders ungrouped rows in workflow order before limiting across multiple pages in direction %s',
    async (direction) => {
      const db = new ModelDb(hierarchy)
      const ordered = [backlog, todo, progress, review, done]
      for (const it of ordered) {
        await db.tx(
          txFactory.createTxCreateDoc(
            STATUS_CLASS,
            core.space.Model,
            { name: it.name, ofAttribute: hierarchy.getAttribute(ISSUE_CLASS, 'status')._id, category: it.category },
            it._id
          )
        )
      }
      const issues = Array.from({ length: 100 }, (_, i) => ({
        _id: `issue-${i}` as Ref<Issue>,
        status: ordered[(i * 3) % ordered.length]._id
      }))
      for (const issue of issues) {
        await db.tx(txFactory.createTxCreateDoc(ISSUE_CLASS, core.space.Model, { status: issue.status }, issue._id))
      }

      const expected = direction === SortingOrder.Ascending ? ordered : [...ordered].reverse()
      for (const limit of [20, 50, 100]) {
        const options = getListSortOptions(
          hierarchy,
          ISSUE_CLASS,
          { limit, sort: { status: direction } },
          singleWorkflow
        )
        const rows = await db.findAll<Issue>(ISSUE_CLASS, {}, options)
        const expectedStatuses = expected.flatMap((it) => Array<Ref<Status>>(20).fill(it._id)).slice(0, limit)
        expect(rows.map((row) => row.status)).toEqual(expectedStatuses)
      }
    }
  )
})
