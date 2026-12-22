// SPDX-License-Identifier: EPL-2.0

import core, { type Class, type Doc, type Ref, type TxCreateDoc } from '@hcengineering/core'
import buildModel from '..'

it('registers the action request class in the workspace model', () => {
  const requestClass = 'action-request:class:ActionRequest' as Ref<Class<Doc>>
  const classes = buildModel()
    .getTxes()
    .filter((tx): tx is TxCreateDoc<Class<Doc>> => tx._class === core.class.TxCreateDoc)
    .filter((tx) => tx.objectClass === core.class.Class)
    .map((tx) => tx.objectId)

  expect(classes).toContain(requestClass)
})
