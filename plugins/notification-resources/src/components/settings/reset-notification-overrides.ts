// SPDX-License-Identifier: EPL-2.0

import type { Doc, TxOperations } from '@hcengineering/core'
import platform, { setPlatformStatus, Severity, Status, unknownError } from '@hcengineering/platform'

export async function resetNotificationOverrides (
  client: Pick<TxOperations, 'apply'>,
  overrides: readonly Doc[]
): Promise<void> {
  if (overrides.length === 0) return
  try {
    const operations = client.apply()
    for (const override of overrides) await operations.remove(override)
    if (!(await operations.commit()).result) {
      await setPlatformStatus(new Status(Severity.ERROR, platform.status.InternalServerError, {}))
    }
  } catch (error) {
    await setPlatformStatus(unknownError(error))
  }
}
