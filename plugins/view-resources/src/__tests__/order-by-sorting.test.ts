// SPDX-License-Identifier: EPL-2.0

import core, {
  type AnyAttribute,
  type Attribute,
  type Class,
  ClassifierKind,
  type Doc,
  Hierarchy,
  type Ref,
  type RefTo,
  SortingOrder,
  type Space,
  type Status,
  type TxOperations
} from '@hcengineering/core'
import task from '@hcengineering/task'
import { getOrderBySorting } from '../order-by-sorting'
import * as utils from '../utils'

jest.mock('@hcengineering/presentation', () => ({
  getAttributePresenterClass: (_hierarchy: Hierarchy, type: { to: Ref<Class<Doc>> }) => ({
    attrClass: type.to,
    category: 'object'
  })
}))
jest.mock('../utils', () => ({ sortCategories: jest.fn() }))

const statusClass = 'test:class:IssueStatus' as Ref<Class<Status>>
const projectId = 'test:space:Project' as Ref<Space>

function status (id: string, _class: Ref<Class<Status>> = statusClass): Status {
  return {
    _id: id as Ref<Status>,
    _class,
    space: core.space.Model,
    modifiedOn: 0,
    modifiedBy: core.account.System,
    ofAttribute: 'test:attribute:Status' as Ref<Attribute<Status>>,
    name: id
  }
}

function createHierarchy (): Hierarchy {
  const hierarchy = new Hierarchy()
  const attributeType: RefTo<Status> = { _class: core.class.RefTo, label: core.string.Ref, to: statusClass }
  const attribute: AnyAttribute = {
    _id: 'test:attribute:Status' as Ref<AnyAttribute>,
    _class: core.class.Attribute,
    space: core.space.Model,
    modifiedOn: 0,
    modifiedBy: core.account.System,
    label: core.string.Status,
    attributeOf: core.class.Doc,
    name: 'status',
    type: attributeType
  }
  const classDoc: Class<Doc> = {
    _id: statusClass,
    _class: core.class.Class,
    space: core.space.Model,
    modifiedOn: 0,
    modifiedBy: core.account.System,
    label: core.string.Class,
    kind: ClassifierKind.CLASS
  }
  jest.spyOn(hierarchy, 'findAttribute').mockReturnValue(attribute)
  jest.spyOn(hierarchy, 'getClass').mockReturnValue(classDoc)
  jest.spyOn(hierarchy, 'hasMixin').mockReturnValue(true)
  jest.spyOn(hierarchy, 'isDerived').mockImplementation((value, base) => {
    return (
      (value === core.class.RefTo && base === core.class.RefTo) ||
      (value === statusClass && (base === core.class.Status || base === statusClass))
    )
  })
  return hierarchy
}

describe('getOrderBySorting', () => {
  afterEach(() => {
    jest.clearAllMocks()
    jest.restoreAllMocks()
  })

  it('builds rules only for statuses available in the selected project', async () => {
    const hierarchy = createHierarchy()
    const findOne = jest.fn(async () => ({
      $lookup: {
        type: { statuses: [{ _id: 'first' }, { _id: 'second' }] }
      }
    }))
    const client = { getHierarchy: () => hierarchy, findOne } as unknown as TxOperations
    const sortCategories = jest
      .spyOn(utils, 'sortCategories')
      .mockImplementation(async (_client, _attrClass, _space, values) => [...values].reverse())

    const sorting = await getOrderBySorting(
      client,
      core.class.Doc,
      ['status', SortingOrder.Ascending],
      projectId,
      [status('first'), status('second'), status('other-project')],
      true
    )

    expect(findOne).toHaveBeenCalledWith(
      task.class.Project,
      { _id: projectId },
      { lookup: { type: task.class.ProjectType } }
    )
    expect(sortCategories).toHaveBeenCalledWith(client, statusClass, projectId, ['first', 'second'])
    expect(sorting).toEqual({
      status: {
        order: SortingOrder.Ascending,
        default: 2,
        cases: [
          { query: 'second', index: 0 },
          { query: 'first', index: 1 }
        ]
      }
    })
  })

  it('returns a usable sort after a transient project lookup failure and recovers on the next request', async () => {
    const hierarchy = createHierarchy()
    const findOne = jest
      .fn()
      .mockRejectedValueOnce(new Error('Project lookup unavailable'))
      .mockResolvedValueOnce({ $lookup: { type: { statuses: [{ _id: 'first' }] } } })
    const client = { getHierarchy: () => hierarchy, findOne } as unknown as TxOperations
    const orderBy: ['status', SortingOrder] = ['status', SortingOrder.Ascending]
    const statuses = [status('first')]
    jest.spyOn(utils, 'sortCategories').mockResolvedValue(['first' as Ref<Status>])

    await expect(getOrderBySorting(client, core.class.Doc, orderBy, projectId, statuses, true)).resolves.toEqual({
      status: SortingOrder.Ascending
    })
    await expect(getOrderBySorting(client, core.class.Doc, orderBy, projectId, statuses, true)).resolves.toMatchObject({
      status: { cases: [{ query: 'first', index: 0 }] }
    })
  })

  it('waits for the initial status load instead of returning fallback sorting', async () => {
    const hierarchy = createHierarchy()
    const findOne = jest.fn()
    const client = { getHierarchy: () => hierarchy, findOne } as unknown as TxOperations
    const sortCategories = jest.spyOn(utils, 'sortCategories')

    await expect(
      getOrderBySorting(client, core.class.Doc, ['status', SortingOrder.Ascending], projectId, [], false)
    ).resolves.toBeUndefined()
    expect(findOne).not.toHaveBeenCalled()
    expect(sortCategories).not.toHaveBeenCalled()
  })
})
