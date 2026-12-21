// SPDX-License-Identifier: EPL-2.0

import type { Doc, TxCreateDoc } from '@hcengineering/core'
import { Builder } from '@hcengineering/model'
import core, { createModel as createCoreModel } from '@hcengineering/model-core'
import presentation from '@hcengineering/model-presentation'
import tracker from '@hcengineering/model-tracker'
import type { ComponentExtensionId } from '@hcengineering/ui'
import { createModel } from '../index'

interface TestComponentPointExtension extends Doc {
  extension: ComponentExtensionId
}

function getRegistrations (
  builder: Builder,
  extension: ComponentExtensionId
): Array<TxCreateDoc<TestComponentPointExtension>> {
  return builder.getTxes().filter((tx): tx is TxCreateDoc<TestComponentPointExtension> => {
    if (tx._class !== core.class.TxCreateDoc) return false
    const create = tx as TxCreateDoc<TestComponentPointExtension>
    return (
      create.objectClass === presentation.class.ComponentPointExtension && create.attributes.extension === extension
    )
  })
}

describe('issue request header extension', () => {
  it('uses the header available to guests and readonly users instead of edit-only actions', () => {
    const builder = new Builder()
    createCoreModel(builder)
    createModel(builder)

    expect(getRegistrations(builder, tracker.extensions.EditIssueHeader)).toHaveLength(1)
    expect(getRegistrations(builder, tracker.extensions.EditIssueActions)).toHaveLength(0)
  })
})
