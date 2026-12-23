// SPDX-License-Identifier: EPL-2.0

const CIRCULAR = '[Circular]'

const MAX_ERROR_CAUSE_DEPTH = 4
const SAFE_CODE_PATTERN = /^(?:ERR_|HTTP_|E)[A-Z0-9_]{1,60}$/
const SAFE_NAME_PATTERN = /^(?:Error|[A-Za-z][A-Za-z0-9]{0,62}(?:Error|Exception))$/

function readErrorField (error: object, key: string): unknown {
  try {
    return (error as Record<string, unknown>)[key]
  } catch {
    return undefined
  }
}

function safeErrorCode (value: unknown): string | number | undefined {
  if (typeof value === 'string' && SAFE_CODE_PATTERN.test(value)) return value
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value
  return undefined
}

function safeErrorMessage (code: string | number | undefined): string {
  if (code === 'EADDRINUSE') return 'Address already in use'
  if (code === 'EACCES') return 'Permission denied'
  if (code === 'ECONNREFUSED') return 'Connection refused'
  if (code === 'ERR_REQUEST') return 'Request failed'
  if (code === 'ERR_STARTUP') return 'Startup failed'
  if (code === 'ERR_CLEANUP') return 'Cleanup failed'
  if (code === 'ERR_STORAGE_CONFIG') return 'Invalid storage configuration'
  if (code === 'ERR_STORAGE_ENDPOINT') return 'Invalid storage endpoint'
  if (code === 'ERR_STORAGE_DUPLICATE') return 'Duplicate storage name'
  if (code === 'ERR_STORAGE_KIND') return 'Unsupported storage kind'
  return 'Operation failed'
}

function errorDetails (error: unknown, seen: Set<object>, depth: number): Record<string, unknown> {
  if (typeof error !== 'object' || error === null) return { message: 'Operation failed' }
  if (seen.has(error)) return { message: CIRCULAR }
  if (depth >= MAX_ERROR_CAUSE_DEPTH) return { message: '[Cause limit reached]' }
  seen.add(error)

  const rawName = readErrorField(error, 'name')
  const code = safeErrorCode(readErrorField(error, 'code'))
  if (typeof rawName !== 'string' && code === undefined) {
    return { message: 'Operation failed' }
  }
  const result: Record<string, unknown> = {
    name: typeof rawName === 'string' && SAFE_NAME_PATTERN.test(rawName) ? rawName : 'Error',
    message: safeErrorMessage(code)
  }
  if (code !== undefined) result.code = code

  const cause = readErrorField(error, 'cause')
  if (cause !== undefined) result.cause = errorDetails(cause, seen, depth + 1)
  return result
}

/**
 * Returns a bounded diagnostic built from validated fields and safe message templates.
 * Arbitrary error messages, stacks and object fields are never copied into logs.
 * @public
 */
export function getSafeErrorDetails (error: unknown): Record<string, unknown> {
  return errorDetails(error, new Set<object>(), 0)
}

