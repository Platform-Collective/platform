// SPDX-License-Identifier: EPL-2.0

import core, { DOMAIN_MODEL, type Hierarchy } from '@hcengineering/core'
import board from '@hcengineering/board'
import { Builder } from '@hcengineering/model'
import { createModel as createCoreModel } from '@hcengineering/model-core'
import { createModel as createTaskModel } from '@hcengineering/model-task'
import { createModel as createBoardModel } from '../index'
import boardModel from '../plugin'

/** The hierarchy of the real core, task and board model, in the order the application builds it. */
function buildBoardHierarchy (): Hierarchy {
  const builder = new Builder()
  createCoreModel(builder)
  createTaskModel(builder)
  createBoardModel(builder)
  return builder.hierarchy
}

describe('board model', () => {
  const hierarchy = buildBoardHierarchy()

  it('keeps the lists archived on a board as status references stored on the board', () => {
    const attribute = hierarchy.findAttribute(board.class.Board, 'archivedStatuses')

    expect(attribute).toBeDefined()
    expect(attribute?.attributeOf).toBe(board.class.Board)
    expect(attribute?.label).toBe(boardModel.string.ArchivedLists)
    expect(attribute?.type).toMatchObject({
      _class: core.class.ArrOf,
      of: { _class: core.class.RefTo, to: core.class.Status }
    })
  })

  it('leaves the model statuses shared by all boards of a type without an archive flag', () => {
    expect(hierarchy.findDomain(core.class.Status)).toBe(DOMAIN_MODEL)
    expect(hierarchy.findAttribute(core.class.Status, 'isArchived')).toBeUndefined()
    expect(hierarchy.findAttribute(core.class.Status, 'archivedStatuses')).toBeUndefined()
  })
})
