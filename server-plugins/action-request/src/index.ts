// SPDX-License-Identifier: EPL-2.0

import type { Plugin, Resource } from '@hcengineering/platform'
import { plugin } from '@hcengineering/platform'
import type { TriggerFunc } from '@hcengineering/server-core'
import type { TypeMatchFunc } from '@hcengineering/server-notification'

export const serverActionRequestId = 'server-action-request' as Plugin

export default plugin(serverActionRequestId, {
  trigger: {
    OnActionRequest: '' as Resource<TriggerFunc>,
    OnReminderScheduleChanged: '' as Resource<TriggerFunc>
  },
  function: {
    SuppressGenericNotification: '' as TypeMatchFunc
  }
})
