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
const ERROR_KEY_PATTERN = /\b([A-Za-z][A-Za-z0-9_.-]{0,80})(?:["'])?\s*[:=]\s*("(?:\\.|[^"\\])*(")?|'(?:\\.|[^'\\])*(')?|\S+)/g
const ERROR_AUTH_PATTERN = /\b(?:Bearer|Basic|AUTH\s+(?:PLAIN|LOGIN|XOAUTH2|CRAM-MD5))\s+([^\s]+)/gi
const SENSITIVE_ERROR_KEYS = new Set([
  'accesskeyid',
  'clientassertion',
  'assertion',
  'codeverifier',
  'refreshtoken',
  'idtoken',
  'session',
  'sessionid',
  'signature',
  'sas'
])
const ERROR_JWT_PATTERN = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g
type Redaction = [number, number, boolean]
function sanitizeErrorMessage (message: string): string {
  const text = message.length > MAX_ERROR_MESSAGE_LENGTH
    ? message.slice(0, MAX_ERROR_MESSAGE_LENGTH).replace(/\s*\S*$/, '').trimEnd() || '[Truncated]'
    : message
  const ranges: Redaction[] = []
  ERROR_KEY_PATTERN.lastIndex = 0
  for (let match = ERROR_KEY_PATTERN.exec(text); match !== null; match = ERROR_KEY_PATTERN.exec(text)) {
    const key = match[1]
    const value = match[2]
    const normalizedKey = key.toLowerCase().replace(/[-_.]/g, '')
    if (!isSensitiveKey(key) && !SENSITIVE_ERROR_KEYS.has(normalizedKey) && key.toLowerCase() !== 'key') {
      ERROR_KEY_PATTERN.lastIndex = match.index + match[0].length - value.length
      continue
    }
    let start = match.index + match[0].length - value.length
    if (/(?:authorization|cookie)$/.test(key.toLowerCase().replace(/[-_.]/g, ''))) {
      const lineEnd = text.indexOf('\n', start)
      ranges.push([start, lineEnd < 0 ? text.length : lineEnd, false])
    } else {
      if (value[0] === '"' || value[0] === "'") start++
      const end = match.index + match[0].length - (match[3] || match[4] ? 1 : 0)
      if (end > start) ranges.push([start, end, false])
    }
  }
  for (const match of text.matchAll(ERROR_AUTH_PATTERN)) {
    const start = match.index + match[0].length - match[1].length
    ranges.push([start, start + match[1].length, false])
  }
  for (const match of text.matchAll(/\S+/g)) {
    const word = match[0]
    const scheme = word.indexOf('://')
    const colon = word.indexOf(':')
    const at = word.lastIndexOf('@')
    if (at > colon && colon >= 0) ranges.push([match.index + (scheme < 0 ? 0 : scheme + 3), match.index + at + 1, true])
    const query = word.search(/[?#]/)
    if (query >= 0) {
      const queryWithoutPath =
        word[query] === '?' && (query === 0 || /^\?[A-Za-z][A-Za-z0-9_.-]*=/.test(word.slice(query)))
      if (word.includes('/') || queryWithoutPath) ranges.push([match.index + query, match.index + word.length, true])
    }
  }
  for (const match of text.matchAll(ERROR_JWT_PATTERN)) ranges.push([match.index, match.index + match[0].length, false])
  const changes = [new Int16Array(text.length + 1), new Int16Array(text.length + 1)]
  for (const [start, end, erase] of ranges) {
    changes[erase ? 1 : 0][start]++
    changes[erase ? 1 : 0][end]--
  }
  let result = ''
  let cursor = 0
  let marked = false
  let activeMarks = 0
  let activeErases = 0
  for (let i = 0; i <= text.length; i++) {
    activeMarks += changes[0][i]
    activeErases += changes[1][i]
    if (activeMarks + activeErases > 0) {
      if (cursor >= 0) { result += text.slice(cursor, i); cursor = -1 }
      marked ||= activeMarks > 0 && activeErases === 0
    } else if (cursor < 0) {
      if (marked) result += REDACTED
      cursor = i
      marked = false
    }
  }
  return result + text.slice(cursor)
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
