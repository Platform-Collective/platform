// SPDX-License-Identifier: EPL-2.0
import core, { TxProcessor, type Doc, type TxCreateDoc } from '@hcengineering/core'
import { Builder } from '@hcengineering/model'
import { createModel as createCoreModel } from '@hcengineering/model-core'
import { createModel as createTaskModel } from '@hcengineering/model-task'
import view from '@hcengineering/model-view'
import type { Action } from '@hcengineering/view'
import { createModel } from '../index'
import tracker from '../plugin'

it('overrides generic deletion for template rows while preserving delete availability', () => {
  const builder = new Builder()
  createCoreModel(builder)
  createTaskModel(builder)
  createModel(builder)
  const actions = builder
    .getTxes()
    .filter((tx) => tx._class === core.class.TxCreateDoc && (tx as TxCreateDoc<Doc>).objectClass === view.class.Action)
    .map((tx) => TxProcessor.createDoc2Doc(tx as TxCreateDoc<Action>))

  expect(actions).toContainEqual(
    expect.objectContaining({
      target: tracker.class.IssueTemplate,
      label: view.string.Delete,
      input: 'any',
      visibilityTester: view.function.CanDeleteObject,
      context: { mode: ['context', 'browser'], group: 'remove' },
      override: [view.action.Delete]
    })
  )
})
