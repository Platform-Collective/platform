// SPDX-License-Identifier: EPL-2.0

import actionRequest from '@hcengineering/action-request'
import { Analytics } from '@hcengineering/analytics'
import { translate, type IntlString } from '@hcengineering/platform'
import { addNotification, NotificationSeverity } from '@hcengineering/ui'
import { SimpleNotification } from '@hcengineering/view-resources'

export async function showActionRequestError (
  label: IntlString,
  error: unknown,
  isCurrent?: () => boolean
): Promise<void> {
  Analytics.handleError(error instanceof Error ? error : new Error(String(error)))
  const title = await translate(actionRequest.string.ActionRequest, {})
  const message = await translate(label, {})
  if (isCurrent === undefined || isCurrent()) {
    addNotification(title, message, SimpleNotification, undefined, NotificationSeverity.Error)
  }
}

/** Tells the author of a sent comment that some mentioned people were not asked for a response. */
export async function showExcludedRecipients (): Promise<void> {
  const title = await translate(actionRequest.string.ActionRequest, {})
  const message = await translate(actionRequest.string.RecipientsWithoutAccess, {})
  addNotification(title, message, SimpleNotification, undefined, NotificationSeverity.Warning)
}
