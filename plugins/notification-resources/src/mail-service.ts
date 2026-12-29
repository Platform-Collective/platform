// SPDX-License-Identifier: EPL-2.0

import { Analytics } from '@hcengineering/analytics'
import type { Client } from '@hcengineering/core'
import { NOTIFICATION_CONFIG_DOMAIN, type NotificationServerConfig } from '@hcengineering/notification'
import { get, writable } from 'svelte/store'

/**
 * Whether the server that delivers notifications has a mail service. Notification defaults depend on it.
 * Undefined means that it is unknown: not loaded yet, the request failed, or the server is older and does not report it.
 * The front configuration is not used because its mail URL controls the login page and can differ.
 */
export const mailServiceConfigured = writable<boolean | undefined>(undefined)

type ConfigClient = Pick<Client, 'domainRequest'>

let lastRequest = 0

/** Loads the state for a new client. The answer of the previous server is not kept. */
export async function loadMailServiceState (client: ConfigClient): Promise<void> {
  mailServiceConfigured.set(undefined)
  await refreshMailServiceState(client)
}

/** Loads the state again. If that fails, the last answer of this server stays. */
export async function refreshMailServiceState (client: ConfigClient): Promise<void> {
  const request = ++lastRequest
  let configured: boolean | undefined
  try {
    const { value } = await client.domainRequest<NotificationServerConfig | null | undefined>(
      NOTIFICATION_CONFIG_DOMAIN,
      { getConfig: {} },
      { retry: true }
    )
    configured = value?.mailConfigured
  } catch (err: any) {
    console.error('Failed to load the notification server configuration', err)
    Analytics.handleError(err)
    configured = get(mailServiceConfigured)
  }
  if (request === lastRequest) mailServiceConfigured.set(configured)
}
