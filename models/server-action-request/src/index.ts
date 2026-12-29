// SPDX-License-Identifier: EPL-2.0

import type { Builder } from '@hcengineering/model'
import core from '@hcengineering/core'
import chunter from '@hcengineering/chunter'
import serverCore, { type TxValidator } from '@hcengineering/server-core'
import serverNotification from '@hcengineering/server-notification'
import notification from '@hcengineering/notification'
import tracker from '@hcengineering/tracker'
import serverActionRequest from '@hcengineering/server-action-request'
import actionRequest from '@hcengineering/model-action-request'

export { serverActionRequestId } from '@hcengineering/server-action-request'

export function createModel (builder: Builder): void {
  builder.createDoc(serverCore.class.TxValidator, core.space.Model, {
    objectClass: actionRequest.class.ActionRequest,
    validator: serverActionRequest.validator.ValidateActionRequests
  })

  const counters = ['actionRequests', 'openActionRequests']
  const collections = [...counters, ...counters.map((name) => `${actionRequest.mixin.ActionRequestTarget}.${name}`)]
  const counterValidators: Array<Pick<TxValidator, 'objectClass' | 'domain' | 'txMatch'>> = [
    // Checks the counter fields for all task classes.
    { objectClass: core.class.Doc, domain: builder.hierarchy.getDomain(tracker.class.Issue) },
    { objectClass: core.class.Doc, txMatch: { objectClass: core.class.Doc } },
    {
      objectClass: core.class.Doc,
      txMatch: {
        objectClass: { $ne: actionRequest.class.ActionRequest },
        attachedToClass: actionRequest.mixin.ActionRequestTarget
      }
    },
    {
      objectClass: core.class.Doc,
      txMatch: {
        objectClass: { $ne: actionRequest.class.ActionRequest },
        collection: { $in: collections }
      }
    },
    {
      objectClass: core.class.Doc,
      txMatch: { 'operations.attachedToClass': actionRequest.mixin.ActionRequestTarget }
    },
    {
      objectClass: core.class.Doc,
      txMatch: { 'operations.collection': { $in: collections } }
    }
  ]
  for (const validator of counterValidators) {
    builder.createDoc(serverCore.class.TxValidator, core.space.Model, {
      ...validator,
      validator: serverActionRequest.validator.ValidateActionRequestCounters
    })
  }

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
      objectClass: tracker.class.Project,
      _class: core.class.TxUpdateDoc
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

  for (const type of [actionRequest.ids.ResponseRequested, actionRequest.ids.ResponseGiven]) {
    builder.mixin(type, notification.class.NotificationType, serverNotification.mixin.TypeMatch, {
      func: serverActionRequest.function.SuppressGenericNotification
    })
  }
}
