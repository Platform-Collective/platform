// SPDX-License-Identifier: EPL-2.0

import actionRequest from '@hcengineering/model-action-request'
import type { Builder } from '@hcengineering/model'
import notification from '@hcengineering/notification'
import serverActionRequest from '@hcengineering/server-action-request'
import serverNotification from '@hcengineering/server-notification'

import { createModel } from '../index'

describe('action request notification model', () => {
  it('suppresses both types in the generic collaborator notification pipeline', () => {
    const builder = { createDoc: jest.fn(), mixin: jest.fn(), hierarchy: { getDomain: () => 'task' } }
    createModel(builder as unknown as Builder)

    for (const type of [actionRequest.ids.ResponseRequested, actionRequest.ids.ResponseGiven]) {
      expect(builder.mixin).toHaveBeenCalledWith(
        type,
        notification.class.NotificationType,
        serverNotification.mixin.TypeMatch,
        { func: serverActionRequest.function.SuppressGenericNotification }
      )
    }
  })
})
