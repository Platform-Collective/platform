// SPDX-License-Identifier: EPL-2.0

const SENSITIVE_KEY_SUFFIXES = [
  'token',
  'secret',
  'password',
  'passwd',
  'authorization',
  'cookie',
  'apikey',
  'privatekey',
  'secretkey',
  'accesskey',
  'credential',
  'credentials',
  'jwt'
]

function isSensitiveKey (key: string): boolean {
  if (key === '') return false
  const normalized = key.toLowerCase().replace(/[-_.]/g, '')
  return SENSITIVE_KEY_SUFFIXES.some((suffix) => normalized.endsWith(suffix))
}

const CIRCULAR = '[Circular]'
const REDACTED = '[REDACTED]'

const MAX_ERROR_CAUSE_DEPTH = 4
const SAFE_CODE_PATTERN = /^(?:[A-Z][A-Z0-9_]{1,60}|HTTP_[A-Z0-9_]{57,60})$/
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

const MAX_ERROR_MESSAGE_LENGTH = 2048
const ERROR_URL_PATTERN = /(?:(?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:\/\/|\/\/|(?<![^\s<>'"(])[^\s<>/?#:@]+:[^\s<>/?#@]+@|(?<![a-z0-9.-])(?:[a-z0-9-]+(?:\.[a-z0-9-]+)+|localhost)(?::\d+)?(?=[/?#])|\/[^\s<>?#]*(?=[?#]))[^\s<>]*/gi
const ERROR_AUTH_PATTERN = /\b(Bearer|Basic)\s+[^\s]+/gi
const ERROR_KEY_PATTERN = /\b([A-Za-z][A-Za-z0-9_.-]{0,80})(?:["'])?\s*[:=]\s*/g
function readAssignmentValue (message: string, start: number): string | undefined {
  const quote = message[start]
  if (quote === undefined || /\s/.test(quote)) return undefined
  if (quote === '"' || quote === "'") {
    for (let index = start + 1; index < message.length; index++) {
      if (message[index] === '\\') {
        index++
      } else if (message[index] === quote) {
        return message.slice(start, index + 1)
      }
    }
    return message.slice(start)
  }
  let end = start
  while (end < message.length && !/\s/.test(message[end])) end++
  return message.slice(start, end)
}
const ERROR_JWT_PATTERN = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g

function redactErrorAssignments (message: string): string {
  let result = ''
  let cursor = 0
  for (const match of message.matchAll(ERROR_KEY_PATTERN)) {
    if (match.index < cursor) continue
    const key = match[1]
    if (!isSensitiveKey(key) && key.toLowerCase() !== 'key') continue
    const valueStart = match.index + match[0].length
    const value = readAssignmentValue(message, valueStart)
    if (value === undefined) continue
    const quote = value[0] === '"' || value[0] === "'" ? value[0] : ''
    result += message.slice(cursor, valueStart) + `${quote}${REDACTED}${quote}`
    cursor = valueStart + value.length
  }
  return result + message.slice(cursor)
}

function sanitizeErrorMessage (message: string): string {
  const bounded = message.length > MAX_ERROR_MESSAGE_LENGTH
    ? message.slice(0, MAX_ERROR_MESSAGE_LENGTH).replace(/\s*\S*$/, '').trimEnd() || '[Truncated]'
    : message
  const withoutUrls = bounded
    .replace(ERROR_URL_PATTERN, (url) => {
      const scheme = url.indexOf('://')
      const authorityStart = scheme >= 0 ? scheme + 3 : url.startsWith('//') ? 2 : 0
      const suffix = url.slice(authorityStart)
      const end = suffix.search(/[/?#]/)
      const authorityEnd = end < 0 ? url.length : authorityStart + end
      const at = url.lastIndexOf('@', authorityEnd)
      const withoutCredentials = at >= authorityStart ? url.slice(0, authorityStart) + url.slice(at + 1) : url
      const queryOrFragment = withoutCredentials.search(/[?#]/)
      return queryOrFragment < 0 ? withoutCredentials : withoutCredentials.slice(0, queryOrFragment)
    })
    .replace(ERROR_AUTH_PATTERN, '$1 [REDACTED]')
  return redactErrorAssignments(withoutUrls).replace(ERROR_JWT_PATTERN, REDACTED)
}

function errorDetails (error: unknown, seen: Set<object>, depth: number): Record<string, unknown> {
  if (typeof error === 'string') return { message: sanitizeErrorMessage(error) }
  if (typeof error !== 'object' || error === null) return { message: 'Operation failed' }
  if (seen.has(error)) return { message: CIRCULAR }
  if (depth >= MAX_ERROR_CAUSE_DEPTH) return { message: '[Cause limit reached]' }
  seen.add(error)

  const rawName = readErrorField(error, 'name')
  const code = safeErrorCode(readErrorField(error, 'code'))
  const rawMessage = readErrorField(error, 'message')
  if (typeof rawName !== 'string' && code === undefined && typeof rawMessage !== 'string') {
    return { message: 'Operation failed' }
  }
  const result: Record<string, unknown> = {
    name: typeof rawName === 'string' && SAFE_NAME_PATTERN.test(rawName) ? rawName : 'Error',
    message: typeof rawMessage === 'string' && rawMessage !== '' ? sanitizeErrorMessage(rawMessage) : safeErrorMessage(code)
  }
  if (code !== undefined) result.code = code

  const cause = readErrorField(error, 'cause')
  if (cause !== undefined) result.cause = errorDetails(cause, seen, depth + 1)
  return result
}

/**
 * Returns a bounded diagnostic with validated name and code and a sanitized message.
 * Stacks and other object fields are never copied into logs.
 * @public
 */
export function getSafeErrorDetails (error: unknown): Record<string, unknown> {
  return errorDetails(error, new Set<object>(), 0)
}
