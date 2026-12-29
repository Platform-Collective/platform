//
// Copyright © 2026 TraceX SAS.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

// Normalized key suffixes (lowercase, without `-`, `_`, `.`) whose values are always masked.
// Suffix matching covers variants like `idToken`, `client_secret`, `x-api-key`, `sessionToken`.
const SENSITIVE_KEY_SUFFIXES = [
  'token',
  'secret',
  'password',
  'passwd',
  'pwd',
  'passphrase',
  'authorization',
  'cookie',
  'apikey',
  'openaikey',
  'privatekey',
  'secretkey',
  'accesskey',
  'credential',
  'credentials',
  'jwt'
]

const REDACTED = '[REDACTED]'
const CIRCULAR = '[Circular]'
const UNSERIALIZABLE = '[UNSERIALIZABLE]'

function isSensitiveKey (key: string): boolean {
  if (key === '') return false
  const normalized = key.toLowerCase().replace(/[-_.]/g, '')
  return SENSITIVE_KEY_SUFFIXES.some((suffix) => normalized.endsWith(suffix))
}

// No lookbehind: this module also runs in browsers
const URL_USERINFO_PASSWORD = /((?:\b(https?|wss?))?:\/\/[^\s:@[/?#"]*:)((?:(?!:\/\/)[^\s"])+)@/gi
const PORT_WITH_PATH = /^\d{1,5}[/?#]/
// Web URLs may carry a token as the user name (`https://TOKEN@host`), so their whole user info is masked
const WEB_URL_USERINFO = /\b((?:https?|wss?):\/\/)[^\s@/?#"]+@/gi
const SENSITIVE_PARAM =
  /([?&][\w.-]*(?:password|passwd|pwd|passphrase|token|secret|credential|signature|(?:api|access|secret|private)[-_]?key)=)[^\s&#"]+/gi

/**
 * Masks credentials of every URL found in a text: passwords (the user name is kept, except for web URLs)
 * and secret query parameters.
 */
function redactUrlSecrets (value: string): string {
  let result = value
  if (result.includes('://') && result.includes('@')) {
    result = result
      .replace(
        URL_USERINFO_PASSWORD,
        (match: string, prefix: string, webScheme: string | undefined, password: string) =>
          webScheme !== undefined && PORT_WITH_PATH.test(password) ? match : `${prefix}${REDACTED}@`
      )
      .replace(WEB_URL_USERINFO, `$1${REDACTED}@`)
  }
  return result.includes('=') ? result.replace(SENSITIVE_PARAM, `$1${REDACTED}`) : result
}

// Fields of HTTP client errors (axios/gaxios/fetch wrappers) that carry request headers or response bodies
const SENSITIVE_ERROR_FIELDS = new Set(['config', 'request', 'response', 'headers', 'options'])

// Key suffixes (lowercase) whose string values are treated as URLs and passed through `redactUrl`
const URL_KEY_SUFFIXES = ['url', 'uri', 'href']

function isUrlKey (key: string): boolean {
  const lower = key.toLowerCase()
  return URL_KEY_SUFFIXES.some((suffix) => lower.endsWith(suffix))
}

const errorPrinter = (err: Error): object => {
  const { message, stack, ...rest } = err
  const safe: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(rest)) {
    if (SENSITIVE_ERROR_FIELDS.has(k)) continue
    safe[k] = v
  }
  const status = (rest as { response?: { status?: unknown } }).response?.status
  if (status !== undefined) safe.responseStatus = status
  // `cause` is non-enumerable, so it is not part of `rest`; the replacer sanitizes it recursively
  const cause = (err as { cause?: unknown }).cause
  if (cause !== undefined) safe.cause = cause
  return { message, stack, ...safe }
}

/**
 * JSON replacer used for log output: expands errors without request/response details
 * and masks values of sensitive keys (matched by normalized suffix, e.g. `idToken`, `x-api-key`).
 * Passwords and secret parameters inside URLs are masked in any string, regardless of the key.
 * String values of URL-like keys (`url`, `redirectUri`, `href`, ...) are passed through `redactUrl`.
 * Boolean flags (e.g. `hasPassword`) are kept as is.
 * @public
 */
export function logReplacer (key: string, value: any): any {
  if (value != null && value !== '' && typeof value !== 'boolean' && isSensitiveKey(key)) {
    return REDACTED
  }
  if (typeof value === 'string') {
    return isUrlKey(key) ? redactUrl(value) : redactUrlSecrets(value)
  }
  return value instanceof Error ? errorPrinter(value) : value
}

type SafeReplacer = (this: unknown, key: string, value: unknown) => unknown

/**
 * Creates a replacer that applies `logReplacer`, replaces circular references, converts BigInt to string
 * and replaces binary values with a short placeholder, so serialization never fails on these values.
 */
function createSafeReplacer (rootKey: string): SafeReplacer {
  // Objects on the current path as serialized (`replaced`) and as they were before `logReplacer` (`originals`).
  // Errors are replaced by a new object on every visit, so cycles through errors are detected by the originals.
  const ancestors: unknown[] = []
  const originals: unknown[] = []
  let isRoot = true
  return function (this: unknown, key: string, value: unknown): unknown {
    // The first call is for the root value (key ''); it is masked by the field name it is logged under
    const replaced = logReplacer(isRoot ? rootKey : key, value)
    isRoot = false
    if (typeof replaced === 'bigint') return replaced.toString()
    if (replaced === null || typeof replaced !== 'object') return replaced
    // `toJSON` runs before the replacer, so a Buffer arrives here as `{ type, data: [...] }`;
    // the holder (`this`) still keeps the raw value
    const raw = this !== null && typeof this === 'object' ? (this as Record<string, unknown>)[key] : undefined
    if (ArrayBuffer.isView(raw)) return `[binary ${raw.byteLength} bytes]`
    // `this` is the object holding `key`; drop ancestors which are not on the current path
    while (ancestors.length > 0 && ancestors[ancestors.length - 1] !== this) {
      ancestors.pop()
      originals.pop()
    }
    if (ancestors.includes(replaced) || originals.includes(value)) return CIRCULAR
    ancestors.push(replaced)
    originals.push(value)
    return replaced
  }
}

/**
 * Serializes a value for log output with `logReplacer` applied at every level.
 * Never throws and never falls back to the raw value: circular references become `[Circular]`,
 * values that still fail to serialize become `[UNSERIALIZABLE]`.
 * `key` is the field name the value is logged under, if any.
 * @public
 */
export function safeLogStringify (value: any, key: string = ''): string | undefined {
  try {
    return JSON.stringify(value, createSafeReplacer(key))
  } catch {
    return JSON.stringify(UNSERIALIZABLE)
  }
}

/**
 * Returns a copy of value that is safe to pass to a logger which does not use `logReplacer` itself
 * (util.inspect / prettyPrint / OTLP attributes). `key` is the field name the value is logged under, if any.
 * @public
 */
export function sanitizeForLog (value: any, key: string = ''): any {
  const replaced = logReplacer(key, value)
  if (typeof replaced === 'bigint') return replaced.toString()
  if (replaced === null || typeof replaced !== 'object') return replaced
  const serialized = safeLogStringify(value, key)
  return serialized === undefined ? undefined : JSON.parse(serialized)
}

/**
 * Applies `sanitizeForLog` to every field of a structured log record.
 * @public
 */
export function sanitizeLogFields<T extends Record<string, unknown>> (fields: T | undefined): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  if (fields === undefined) return result
  for (const [key, value] of Object.entries(fields)) {
    result[key] = sanitizeForLog(value, key)
  }
  return result
}

const SENSITIVE_QUERY_PARAMS = new Set([
  'token',
  'inviteid',
  'access_token',
  'refresh_token',
  'id_token',
  'apikey',
  'api_key',
  'secret',
  'password',
  'code',
  'otp',
  'signature',
  'sig',
  'x-amz-signature'
])

// JWT-like values: three base64url segments, header starts with `eyJ`
const JWT_PATTERN = /^eyJ[\w-]+\.[\w-]+\.[\w-]*$/

function safeDecode (value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function redactPath (path: string): string {
  if (!path.includes('eyJ')) return path
  return path
    .split('/')
    .map((segment) => (JWT_PATTERN.test(safeDecode(segment)) ? REDACTED : segment))
    .join('/')
}

// User info of an absolute URL (`scheme://user:password@host`). Anchored; the authority part ends at the first
// `/`, `?` or `#`, and the last `@` before it is taken, so passwords with an unencoded `@` are masked entirely.
const URL_USER_INFO_PATTERN = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)@/i

/**
 * Removes credentials from URL before logging: user info (`user:password@`), sensitive query parameters
 * (tokens, invite ids, OAuth codes, signatures) and JWT-like values in query parameters or path segments.
 * The user name is kept for non-web URLs with a password: `postgresql://user:[REDACTED]@host`.
 * @public
 */
export function redactUrl (url: string | undefined): string {
  if (url === undefined) return ''
  url = redactUrlSecrets(url).replace(URL_USER_INFO_PATTERN, (match: string, scheme: string, userInfo: string) =>
    userInfo.endsWith(`:${REDACTED}`) ? match : `${scheme}${REDACTED}@`
  )
  const qIdx = url.indexOf('?')
  if (qIdx === -1) return redactPath(url)
  const parts = url
    .slice(qIdx + 1)
    .split('&')
    .map((part) => {
      const eq = part.indexOf('=')
      if (eq === -1) return part
      const key = part.slice(0, eq)
      const decodedKey = safeDecode(key)
      const value = safeDecode(part.slice(eq + 1))
      if (
        SENSITIVE_QUERY_PARAMS.has(decodedKey.toLowerCase()) ||
        isSensitiveKey(decodedKey) ||
        JWT_PATTERN.test(value)
      ) {
        return `${key}=${REDACTED}`
      }
      return part
    })
  return `${redactPath(url.slice(0, qIdx))}?${parts.join('&')}`
}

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
const ERROR_KEY_PATTERN =
  /\b([A-Za-z][A-Za-z0-9_.-]{0,80})(?:["'])?\s*[:=]\s*("(?:\\.|[^"\\])*(")?|'(?:\\.|[^'\\])*(')?|\S+)/g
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
  const text =
    message.length > MAX_ERROR_MESSAGE_LENGTH
      ? message
          .slice(0, MAX_ERROR_MESSAGE_LENGTH)
          .replace(/\s*\S*$/, '')
          .trimEnd() || '[Truncated]'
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
      if (cursor >= 0) {
        result += text.slice(cursor, i)
        cursor = -1
      }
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
    message:
      typeof rawMessage === 'string' && rawMessage !== '' ? sanitizeErrorMessage(rawMessage) : safeErrorMessage(code)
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

type HttpLogToken = (req: any, res: any, arg?: string) => string | undefined

/**
 * Access log format function for `morgan`: same output as morgan `short` format, but URL is passed through `redactUrl`.
 * Usage: `app.use(morgan(safeHttpLogFormat, { stream }))`
 * @public
 */
export function safeHttpLogFormat (tokens: Record<string, HttpLogToken>, req: any, res: any): string {
  const t = (name: string, arg?: string): string => tokens[name]?.(req, res, arg) ?? '-'
  const url = redactUrl(req.originalUrl ?? req.url)
  return `${t('remote-addr')} ${t('remote-user')} ${t('method')} ${url} HTTP/${t('http-version')} ${t('status')} ${t('res', 'content-length')} - ${t('response-time')} ms`
}
