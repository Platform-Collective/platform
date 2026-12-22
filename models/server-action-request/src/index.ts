// SPDX-License-Identifier: EPL-2.0

import type { Builder } from '@hcengineering/model'
import core from '@hcengineering/core'
import chunter from '@hcengineering/chunter'
import serverCore from '@hcengineering/server-core'
import serverNotification from '@hcengineering/server-notification'
import notification from '@hcengineering/notification'
import tracker from '@hcengineering/tracker'
import serverActionRequest from '@hcengineering/server-action-request'
import actionRequest from '@hcengineering/model-action-request'

export { serverActionRequestId } from '@hcengineering/server-action-request'

export function createModel (builder: Builder): void {
  const matches = [
    {
      objectClass: actionRequest.class.ActionRequest,
      _class: { $in: [core.class.TxCreateDoc, core.class.TxUpdateDoc, core.class.TxRemoveDoc] }
    },
    {
      objectClass: chunter.class.ThreadMessage,
      _class: core.class.TxCreateDoc
    },
    {
      objectClass: chunter.class.ChatMessage,
      _class: { $in: [core.class.TxUpdateDoc, core.class.TxRemoveDoc] }
    },
    {
      objectClass: tracker.class.Issue,
      _class: core.class.TxUpdateDoc
    }
  ]

  for (const txMatch of matches) {
    builder.createDoc(serverCore.class.Trigger, core.space.Model, {
      trigger: serverActionRequest.trigger.OnActionRequest,
      txMatch
    })
  }

  builder.createDoc(serverCore.class.Trigger, core.space.Model, {
    trigger: serverActionRequest.trigger.OnReminderScheduleChanged,
    isAsync: true,
    txMatch: {
      objectClass: actionRequest.class.ActionRequest,
      _class: { $in: [core.class.TxCreateDoc, core.class.TxUpdateDoc] }
    }
  })

  for (const type of [actionRequest.ids.ResponseRequested, actionRequest.ids.ResponseGiven]) {
    builder.mixin(type, notification.class.NotificationType, serverNotification.mixin.TypeMatch, {
      func: serverActionRequest.function.SuppressGenericNotification
    })
  }
}
