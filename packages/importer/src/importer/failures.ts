// SPDX-License-Identifier: EPL-2.0

import { sanitizeLogText } from './log'

/**
 * @public
 */
export interface ImportOptions {
  /** Reject at the end of the import if any attachment could not be imported. By default failures are only logged. */
  failOnAttachmentErrors?: boolean
}

export function assertNoAttachmentFailures (failures: string[], options: ImportOptions): void {
  if (options.failOnAttachmentErrors !== true || failures.length === 0) return
  throw new Error(
    `Import finished with ${failures.length} failed attachment(s): ${failures.map(sanitizeLogText).join(', ')}`
  )
}
