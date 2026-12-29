// SPDX-License-Identifier: EPL-2.0

import { Hierarchy, MeasureMetricsContext, ModelDb, type Ref } from '@hcengineering/core'
import buildModel from '@hcengineering/model-all'
import notification, { resolveNotificationTypeEnabled, type NotificationProvider } from '@hcengineering/notification'
import { setMetadata } from '@hcengineering/platform'
import serverNotification, { isMailServiceConfigured } from '@hcengineering/server-notification'

describe('notification defaults of the full model', () => {
  const model = new ModelDb(new Hierarchy())
  model.addTxes(new MeasureMetricsContext('test', {}), buildModel().getTxes(), false)

  const push = notification.providers.PushNotificationProvider
  const email = 'gmail:providers:EmailNotificationProvider' as Ref<NotificationProvider>
  const defaults = model.findAllSync(notification.class.NotificationProviderDefaults, {})
  const types = model.findAllSync(notification.class.NotificationType, {})
  const typeIds = defaults.flatMap((it) => it.disabledTypesWithMail ?? [])
  // Every other type must resolve to the same value with and without a mail service.
  const affected = types.filter((type) => typeIds.includes(type._id))
  const unaffected = types.filter((type) => !typeIds.includes(type._id))
  const onByDefault = affected.filter((type) => type.defaultEnabled).map((type) => type._id)

  function resolve (type: (typeof types)[number], provider: Ref<NotificationProvider>, choice?: boolean): boolean {
    const setting = choice === undefined ? undefined : { enabled: choice }
    return resolveNotificationTypeEnabled(type, provider, setting, undefined, defaults, isMailServiceConfigured())
  }

  afterEach(() => {
    setMetadata(serverNotification.metadata.MailUrl, undefined as unknown as string)
  })

  it('covers 18 types, two of which are on by default without a provider rule', () => {
    expect(affected).toHaveLength(18)
    expect(onByDefault.sort()).toEqual([
      'card:ids:CardMessageNotification',
      'documents:notification:ReviewNotification'
    ])
  })

  it.each([undefined, ''])('keeps the previous defaults of both providers when the URL is %p', (url) => {
    setMetadata(serverNotification.metadata.MailUrl, url as string)
    for (const type of affected) {
      expect([type._id, resolve(type, push), resolve(type, email)]).toEqual([
        type._id,
        type.defaultEnabled,
        type.defaultEnabled
      ])
      expect(resolve(type, email, true)).toBe(true)
      expect(resolve(type, push, false)).toBe(false)
    }
  })

  it('uses email instead of push when the URL is set', () => {
    setMetadata(serverNotification.metadata.MailUrl, 'http://mail.example.test')
    for (const type of affected) {
      expect([type._id, resolve(type, push), resolve(type, email)]).toEqual([type._id, false, true])
      expect(resolve(type, email, false)).toBe(false)
      expect(resolve(type, push, true)).toBe(true)
    }
  })

  it('does not change any other type', () => {
    const state = (): unknown[] => unaffected.map((type) => [type._id, resolve(type, push), resolve(type, email)])
    const without = state()
    setMetadata(serverNotification.metadata.MailUrl, 'http://mail.example.test')
    expect(state()).toEqual(without)
  })
})
