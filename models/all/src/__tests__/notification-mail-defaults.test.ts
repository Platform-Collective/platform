// SPDX-License-Identifier: EPL-2.0

import { Hierarchy, MeasureMetricsContext, ModelDb } from '@hcengineering/core'
import gmail from '@hcengineering/model-gmail'
import notification from '@hcengineering/model-notification'
import buildModel from '..'

describe('notification types that default to email instead of push', () => {
  const model = new ModelDb(new Hierarchy())
  model.addTxes(new MeasureMetricsContext('test', {}), buildModel().getTxes(), false)

  const defaults = model.findAllSync(notification.class.NotificationProviderDefaults, {})
  const push = defaults.filter((it) => it.provider === notification.providers.PushNotificationProvider)
  const email = defaults.filter((it) => it.provider === gmail.providers.EmailNotificationProvider)
  const typeIds = push.flatMap((it) => it.disabledTypesWithMail ?? [])

  it('lists every type once', () => {
    expect(typeIds.length).toBeGreaterThan(0)
    expect(new Set(typeIds).size).toBe(typeIds.length)
  })

  it.each(typeIds)('%s exists in the full model and no other default overrides it', (typeId) => {
    expect(model.findAllSync(notification.class.NotificationType, { _id: typeId })).toHaveLength(1)
    expect(push.some((it) => it.enabledTypes.includes(typeId))).toBe(false)
    expect(email.some((it) => it.enabledTypes.includes(typeId))).toBe(false)
    expect(email.some((it) => it.enabledTypesWithMail?.includes(typeId))).toBe(true)
    expect(email.some((it) => it.ignoredTypes.includes(typeId))).toBe(false)
  })
})
