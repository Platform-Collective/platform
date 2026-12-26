// SPDX-License-Identifier: EPL-2.0

import actionRequest from '@hcengineering/action-request'
import type { Doc, TxCreateDoc } from '@hcengineering/core'
import { Builder } from '@hcengineering/model'
import core, { createModel as createCoreModel } from '@hcengineering/model-core'
import presentation from '@hcengineering/model-presentation'
import tracker from '@hcengineering/model-tracker'
import type { AnyComponent, ComponentExtensionId } from '@hcengineering/ui'
import { createModel } from '../index'

interface TestComponentPointExtension extends Doc {
  component: AnyComponent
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
  it('registers the action request component in the issue header available to guests', () => {
    const builder = new Builder()
    createCoreModel(builder)
    createModel(builder)

    expect(
      getRegistrations(builder, tracker.extensions.EditIssueHeader).map(({ attributes }) => attributes.component)
    ).toEqual([actionRequest.component.IssueActionRequests])
  })
})
