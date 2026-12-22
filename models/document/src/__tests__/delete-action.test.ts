// SPDX-License-Identifier: EPL-2.0
import core, { TxProcessor, type Doc, type TxCreateDoc } from '@hcengineering/core'
import { Builder } from '@hcengineering/model'
import { createModel as createCoreModel } from '@hcengineering/model-core'
import view, { createModel as createViewModel } from '@hcengineering/model-view'
import type { Action } from '@hcengineering/view'
import { createModel } from '../index'
import document from '../plugin'

it('keeps the availability and the shortcut of the generic delete action and enables the shortcut', () => {
  const builder = new Builder()
  createCoreModel(builder)
  createViewModel(builder)
  createModel(builder)
  const actions = builder
    .getTxes()
    .filter((tx) => tx._class === core.class.TxCreateDoc && (tx as TxCreateDoc<Doc>).objectClass === view.class.Action)
    .map((tx) => TxProcessor.createDoc2Doc(tx as TxCreateDoc<Action>))

  const generic = actions.find((action) => action._id === view.action.Delete)
  const own = actions.find((action) => action._id === document.action.DeleteDocument)

  expect(generic).toBeDefined()
  expect(own?.override).toEqual([view.action.Delete])
  expect(own?.visibilityTester).toBeDefined()
  expect(own?.keyBinding).toEqual(['Meta + Backspace'])
  expect(own?.keyBinding).toEqual(generic?.keyBinding)
  expect(own?.checkedShortcut).toBe(true)
  expect(own?.input).toEqual(generic?.input)
  // Other actions with a visibility tester keep their shortcut disabled.
  expect(actions.filter((action) => action.checkedShortcut === true)).toEqual([own])
  expect(own?.context).toEqual(generic?.context)
  expect(own?.visibilityTester).toEqual(generic?.visibilityTester)
})
