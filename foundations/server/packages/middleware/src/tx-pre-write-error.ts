// SPDX-License-Identifier: EPL-2.0

import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'

/**
 * A definitive validation or permission rejection of the identified transaction before dispatch.
 * @public
 */
export class TxPreWriteError extends PlatformError<Record<string, never>> {
  constructor (
    readonly txId: string | undefined,
    readonly reason: 'invalid' | 'forbidden'
  ) {
    const code = reason === 'forbidden' ? platform.status.Forbidden : platform.status.BadRequest
    super(new Status(Severity.ERROR, code, {}))
  }
}
