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
const ERROR_KEY_PATTERN = /\b([A-Za-z][A-Za-z0-9_.-]{0,80})(?:["'])?\s*[:=]\s*/g
const ERROR_AUTH_PATTERN = /\b(?:Bearer|Basic)\s+([^\s]+)/gi
const ERROR_JWT_PATTERN = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g
const ERROR_WORD_PATTERN = /\S+/g

type Redaction = [start: number, end: number, erase: boolean]

function assignmentEnd (message: string, start: number): number {
  const quote = message[start]
  if (quote === '"' || quote === "'") {
    for (let i = start + 1; i < message.length; i++) {
      if (message[i] === '\\') i++
      else if (message[i] === quote) return i
    }
    return message.length
  }
  let end = start
  while (end < message.length && !/\s/.test(message[end])) end++
  return end
}

function sanitizeErrorMessage (message: string): string {
  const bounded = message.length > MAX_ERROR_MESSAGE_LENGTH
    ? message.slice(0, MAX_ERROR_MESSAGE_LENGTH).replace(/\s*\S*$/, '').trimEnd() || '[Truncated]'
    : message
  const ranges: Redaction[] = []
  for (const match of bounded.matchAll(ERROR_KEY_PATTERN)) {
    const key = match[1]
    if (!isSensitiveKey(key) && key.toLowerCase() !== 'key') continue
    let start = match.index + match[0].length
    if (start >= bounded.length) continue
    if (/(?:authorization|cookie)$/.test(key.toLowerCase().replace(/[-_.]/g, ''))) {
      let end = bounded.indexOf('\n', start)
      if (end < 0) end = bounded.length
      ranges.push([start, end, false])
    } else {
      const end = assignmentEnd(bounded, start)
      if (bounded[start] === '"' || bounded[start] === "'") start++
      if (end > start) ranges.push([start, end, false])
    }
  }
  for (const match of bounded.matchAll(ERROR_AUTH_PATTERN)) {
    const start = match.index + match[0].length - match[1].length
    ranges.push([start, start + match[1].length, false])
  }
  for (const match of bounded.matchAll(ERROR_WORD_PATTERN)) {
    const word = match[0]
    const scheme = word.indexOf('://')
    const colon = word.indexOf(':')
    const at = word.lastIndexOf('@')
    if (at > colon && colon >= 0) ranges.push([match.index + (scheme >= 0 ? scheme + 3 : 0), match.index + at + 1, true])
    const query = word.search(/[?#]/)
    if (query >= 0 && word.includes('/')) ranges.push([match.index + query, match.index + word.length, true])
  }
  for (const match of bounded.matchAll(ERROR_JWT_PATTERN)) ranges.push([match.index, match.index + match[0].length, false])

  const marks = new Int16Array(bounded.length + 1)
  const erasures = new Int16Array(bounded.length + 1)
  for (const [start, end, erase] of ranges) {
    const changes = erase ? erasures : marks
    changes[start]++
    changes[end]--
  }
  let result = ''
  let cursor = 0
  let marked = false
  let activeMarks = 0
  let activeErasures = 0
  for (let i = 0; i <= bounded.length; i++) {
    activeMarks += marks[i]
    activeErasures += erasures[i]
    if (activeMarks + activeErasures > 0) {
      if (cursor >= 0) {
        result += bounded.slice(cursor, i)
        cursor = -1
      }
      marked ||= activeMarks > 0
    } else if (cursor < 0) {
      if (marked) result += REDACTED
      cursor = i
      marked = false
    }
  }
  return result + bounded.slice(cursor)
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
