// SPDX-License-Identifier: EPL-2.0

import platform, { PlatformError } from '@hcengineering/platform'
import { existsSync } from 'fs'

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

const ERROR_CLASSES = ['AggregateError', 'AssertionError', 'RangeError', 'ReferenceError', 'TypeError', 'URIError']
const MAX_CALL_SITES = 5
const origins = new WeakMap<Error, string>()

function describeCallSite (site: NodeJS.CallSite): string | undefined {
  const file = site.getFileName()
  if (site.isEval() || file == null || !/^(\/|[a-z]:\\|file:)/i.test(file)) return undefined
  const parts = file.split(/[\\/]/)
  const root = Math.max(parts.lastIndexOf('lib'), parts.lastIndexOf('src'))
  // Outside a package, for example in a bundle, the file name is enough
  const inPackage = root > 0 && existsSync([...parts.slice(0, root), 'package.json'].join('/'))
  const name = parts.slice(inPackage ? root - 1 : -1).join('/')
  return `${name}:${site.getLineNumber() ?? 0}:${site.getColumnNumber() ?? 0}`
}

/**
 * Returns the code positions an error comes from, as `package/lib/file.js:line:column`.
 * They are read from the structured call sites and never from the stack text, because a message can contain lines that
 * look like a stack. Function names are left out because they can be computed from data.
 * The result is empty if the stack was already formatted or if the application has its own stack formatter.
 */
function getOrigin (error: Error): string {
  const known = origins.get(error)
  if (known !== undefined) return known

  const property = Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace')
  const formatter = property?.value
  const isNodeFormatter = typeof formatter === 'function' && formatter.name === 'ErrorPrepareStackTrace'
  if (property !== undefined && (property.configurable !== true || (!isNodeFormatter && formatter !== undefined))) {
    return ''
  }

  const found: string[] = []
  try {
    Object.defineProperty(Error, 'prepareStackTrace', {
      configurable: true,
      value: (err: Error, sites: NodeJS.CallSite[]) => {
        for (const site of err === error ? sites : []) {
          const position = describeCallSite(site)
          if (position !== undefined) found.push(position)
          if (found.length === MAX_CALL_SITES) break
        }
        // The result becomes error.stack, so keep the usual format for other readers
        if (isNodeFormatter) return formatter(err, sites)
        return [String(err), ...sites.map((site) => `    at ${String(site)}`)].join('\n')
      }
    })
    // Formats the stack
    String(error.stack)
  } finally {
    if (property !== undefined) Object.defineProperty(Error, 'prepareStackTrace', property)
    else Reflect.deleteProperty(Error, 'prepareStackTrace')
  }
  const origin = found.join(' < ')
  origins.set(error, origin)
  return origin
}

function describeUnknownError (error: unknown): string {
  if (!(error instanceof Error)) return 'Unexpected error'
  const details = [ERROR_CLASSES.find((it) => it === error.name) ?? 'Error', getOrigin(error)]
  return `Unexpected error (${details.filter((it) => it !== '').join(' at ')})`
}

/**
 * Describes an error for the log. Only an ImportError keeps its message. Any other error is reduced to a fixed
 * category and a known code or its code positions, because its text can quote imported data or a server response.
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
  return describeUnknownError(error)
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
