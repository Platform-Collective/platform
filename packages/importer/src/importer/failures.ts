// SPDX-License-Identifier: EPL-2.0

import { redactUrl } from '@hcengineering/core'

/**
 * @public
 */
export interface ImportOptions {
  /** Reject at the end of the import if any attachment could not be imported. By default failures are only logged. */
  failOnAttachmentErrors?: boolean
}

const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi
const BEARER_PATTERN = /\bBearer\s+[^\s"',]+/gi
const JWT_PATTERN = /\beyJ[\w-]+\.[\w-]+\.[\w-]*/g

/** Describes an error for the import log without URL credentials or access tokens. */
export function describeImportError (error: unknown): string {
  let message = error instanceof Error ? error.message : String(error)
  // Node.js reports network errors as "fetch failed" and keeps the reason in the cause.
  const code = ((error as Error | undefined)?.cause as NodeJS.ErrnoException | undefined)?.code
  if (typeof code === 'string') message = `${message} (${code})`
  message = message
    .replace(URL_PATTERN, (url) => redactUrl(url))
    .replace(BEARER_PATTERN, 'Bearer [REDACTED]')
    .replace(JWT_PATTERN, '[REDACTED]')
    .trim()
  return message === '' ? 'Unknown error' : message
}

export function assertNoAttachmentFailures (failures: string[], options: ImportOptions): void {
  if (options.failOnAttachmentErrors !== true || failures.length === 0) return
  throw new Error(`Import finished with ${failures.length} failed attachment(s): ${failures.join(', ')}`)
}
