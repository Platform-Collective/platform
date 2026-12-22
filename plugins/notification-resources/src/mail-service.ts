// SPDX-License-Identifier: EPL-2.0

import { Analytics } from '@hcengineering/analytics'
import type { Client } from '@hcengineering/core'
import { NOTIFICATION_CONFIG_DOMAIN, type NotificationServerConfig } from '@hcengineering/notification'
import { writable } from 'svelte/store'

/**
 * Whether the server that delivers notifications has a mail service. Notification defaults depend on it.
 * The front configuration is not used because its mail URL controls the login page and can differ.
 */
export const mailServiceConfigured = writable(false)

let lastRequest = 0

export async function loadMailServiceState (client: Pick<Client, 'domainRequest'>): Promise<void> {
  const request = ++lastRequest
  let configured = false
  try {
    const { value } = await client.domainRequest<NotificationServerConfig | null | undefined>(
      NOTIFICATION_CONFIG_DOMAIN,
      { getConfig: {} },
      { retry: true }
    )
    // Servers without this request answer with an empty value and do not turn push off either.
    configured = value?.mailConfigured === true
  } catch (err: any) {
    console.error('Failed to load the notification server configuration', err)
    Analytics.handleError(err)
  }
  if (request === lastRequest) mailServiceConfigured.set(configured)
}
