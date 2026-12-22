// SPDX-License-Identifier: EPL-2.0

import platform, { PlatformError } from '@hcengineering/platform'

/**
 * An import error whose message may be logged. It contains only fixed text, numbers and the title, file name or
 * identifier of an entry, and never a path, a link, server text or an excerpt of the imported data.
 * @public
 */
export class ImportError extends Error {}

const NETWORK_CODES = [
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET'
]
const FILE_CODES = ['EACCES', 'EISDIR', 'EMFILE', 'ENOENT', 'ENOSPC', 'ENOTDIR', 'EPERM']

/**
 * Describes an error for the log. Only an ImportError keeps its message. Any other error is reduced to a fixed
 * category and a known code, because its text can quote imported data or a server response.
 * @public
 */
export function describeImportError (error: any): string {
  if (error instanceof ImportError) return error.message
  if (error instanceof PlatformError) {
    const code = Object.values<string>(platform.status).find((it) => it === error.status.code)
    return code !== undefined ? `Platform error (${code})` : 'Platform error'
  }
  if (error?.name === 'YAMLException') {
    const line = error.mark?.line
    return typeof line === 'number' ? `Invalid YAML in line ${line + 1}` : 'Invalid YAML'
  }
  if (error?.name === 'SyntaxError') return 'Invalid JSON'
  const code = error?.cause?.code ?? error?.code
  if (NETWORK_CODES.includes(code)) return `Network error (${code})`
  if (FILE_CODES.includes(code)) return `File error (${code})`
  return 'Unexpected error'
}

/** @public */
export function toImportError (error: unknown): ImportError {
  return error instanceof ImportError ? error : new ImportError(describeImportError(error))
}

/**
 * @public
 */
export interface ImportOptions {
  /** Reject at the end of the import if any attachment could not be imported. By default failures are only logged. */
  failOnAttachmentErrors?: boolean
}

export function assertNoAttachmentFailures (failures: string[], options: ImportOptions): void {
  if (options.failOnAttachmentErrors !== true || failures.length === 0) return
  throw new ImportError(`Import finished with ${failures.length} failed attachment(s): ${failures.join(', ')}`)
}
