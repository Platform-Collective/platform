// SPDX-License-Identifier: EPL-2.0
import core, { TxProcessor, type Doc, type TxCreateDoc } from '@hcengineering/core'
import { Builder } from '@hcengineering/model'
import { createModel as createCoreModel } from '@hcengineering/model-core'
import { createModel as createTaskModel } from '@hcengineering/model-task'
import view from '@hcengineering/model-view'
import type { Action } from '@hcengineering/view'
import { createModel } from '../index'
import tracker from '../plugin'

it('registers the six issue actions in the order of the primary menu group', () => {
  const builder = new Builder()
  createCoreModel(builder)
  createTaskModel(builder)
  createModel(builder)
  const actions = builder
    .getTxes()
    .filter((tx) => tx._class === core.class.TxCreateDoc && (tx as TxCreateDoc<Doc>).objectClass === view.class.Action)
    .map((tx) => TxProcessor.createDoc2Doc(tx as TxCreateDoc<Action>))

  const primaryActions = actions
    .filter((action) => action.target === tracker.class.Issue && action.context.mode.includes('context'))
    .flatMap(({ _id, context }) => {
      const order = 'menuOrder' in context ? context.menuOrder : undefined
      return typeof order === 'number' ? [{ _id, order }] : []
    })
    .sort((a, b) => a.order - b.order)

  expect(primaryActions.map(({ _id }) => _id)).toEqual([
    tracker.action.SetStatus,
    tracker.action.SetPriority,
    tracker.action.SetAssignee,
    tracker.action.SetLabels,
    tracker.action.SetDueDate,
    tracker.action.MoveToProject
  ])
  expect(new Set(primaryActions.map(({ order }) => order)).size).toBe(primaryActions.length)
})
