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
const receiver = 'test:receiver' as PersonId
const type = { _id: 'test:type:Comment' as Ref<NotificationType>, defaultEnabled: true } as unknown as NotificationType
const provider = { _id: push, defaultEnabled: true } as unknown as NotificationProvider

const control = {
  modelDb: {
    findAllSync: (_class: Ref<Class<Doc>>) =>
      _class === notification.class.NotificationProviderDefaults
        ? [{ provider: push, ignoredTypes: [], enabledTypes: [], disabledTypesWithMail: [type._id] }]
        : []
  }
} as unknown as TriggerControl

function pushAllowed (userChoice?: boolean): boolean {
  const settings =
    userChoice === undefined ? [] : [{ type: type._id, attachedTo: push, enabled: userChoice, createdBy: receiver }]
  const notificationControl = {
    byProvider: new Map(),
    settingsByProvider: new Map([[push, settings]]),
    workspaceSettingsByProvider: new Map()
  } as unknown as NotificationProviderControl
  return isAllowed(control, [receiver], type, provider, notificationControl)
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

  it.each([undefined, ''])('keeps push on when the mail service URL is %p', async (url) => {
    setMetadata(serverNotification.metadata.MailUrl, url as string)
    expect(pushAllowed()).toBe(true)
    expect(pushAllowed(false)).toBe(false)
    expect(await getConfig()).toEqual({ mailConfigured: false })
  })

  it('turns push off by default when a mail service is configured', async () => {
    setMetadata(serverNotification.metadata.MailUrl, 'http://mail.example.test')
    expect(pushAllowed()).toBe(false)
    expect(pushAllowed(true)).toBe(true)
    expect(await getConfig()).toEqual({ mailConfigured: true })
  })
})
