// SPDX-License-Identifier: EPL-2.0

import { MeasureMetricsContext, type Class, type Doc, type PersonId, type Ref } from '@hcengineering/core'
import notification, {
  NOTIFICATION_CONFIG_DOMAIN,
  type NotificationProvider,
  type NotificationType
} from '@hcengineering/notification'
import { setMetadata } from '@hcengineering/platform'
import type { PipelineContext, TriggerControl } from '@hcengineering/server-core'
import serverNotification from '@hcengineering/server-notification'
import { isAllowed, type NotificationProviderControl } from '../utils'
import { WorkspaceNotificationDefaultsMiddleware } from '../workspaceDefaults'

const push = notification.providers.PushNotificationProvider
const email = 'gmail:providers:EmailNotificationProvider' as Ref<NotificationProvider>
const receiver = 'test:receiver' as PersonId
const pushType = { _id: 'test:type:Message', defaultEnabled: true } as unknown as NotificationType
const mailType = { _id: 'test:type:Comment', defaultEnabled: false } as unknown as NotificationType
const typeIds = [pushType._id, mailType._id]

const control = {
  modelDb: {
    findAllSync: (_class: Ref<Class<Doc>>) =>
      _class === notification.class.NotificationProviderDefaults
        ? [
            { provider: push, ignoredTypes: [], enabledTypes: [], disabledTypesWithMail: typeIds },
            { provider: email, ignoredTypes: [], enabledTypes: [], enabledTypesWithMail: typeIds }
          ]
        : []
  }
} as unknown as TriggerControl

function allowed (provider: Ref<NotificationProvider>, type: NotificationType, userChoice?: boolean): boolean {
  const settings =
    userChoice === undefined ? [] : [{ type: type._id, attachedTo: provider, enabled: userChoice, createdBy: receiver }]
  const notificationControl = {
    byProvider: new Map(),
    settingsByProvider: new Map([[provider, settings]]),
    workspaceSettingsByProvider: new Map()
  } as unknown as NotificationProviderControl
  const providerDoc = { _id: provider, defaultEnabled: true } as unknown as NotificationProvider
  return isAllowed(control, [receiver], type, providerDoc, notificationControl)
}

async function getConfig (): Promise<unknown> {
  const middleware = await WorkspaceNotificationDefaultsMiddleware.create(
    new MeasureMetricsContext('test', {}),
    {} as unknown as PipelineContext
  )
  const result = await middleware.domainRequest(new MeasureMetricsContext('test', {}), NOTIFICATION_CONFIG_DOMAIN, {
    getConfig: {}
  })
  return result.value
}

describe('notification defaults that depend on the mail service', () => {
  afterEach(() => {
    setMetadata(serverNotification.metadata.MailUrl, undefined as unknown as string)
  })

  it.each([undefined, ''])('keeps the previous defaults when the mail service URL is %p', async (url) => {
    setMetadata(serverNotification.metadata.MailUrl, url as string)
    expect(allowed(push, pushType)).toBe(true)
    expect(allowed(push, mailType)).toBe(false)
    expect(allowed(email, mailType)).toBe(false)
    // Personal choices stay as they are
    expect(allowed(push, pushType, false)).toBe(false)
    expect(allowed(email, mailType, true)).toBe(true)
    expect(await getConfig()).toEqual({ mailConfigured: false })
  })

  it('prefers email over push by default when a mail service is configured', async () => {
    setMetadata(serverNotification.metadata.MailUrl, 'http://mail.example.test')
    for (const type of [pushType, mailType]) {
      expect(allowed(push, type)).toBe(false)
      expect(allowed(email, type)).toBe(true)
      expect(allowed(push, type, true)).toBe(true)
      expect(allowed(email, type, false)).toBe(false)
    }
    expect(await getConfig()).toEqual({ mailConfigured: true })
  })
})
