// SPDX-License-Identifier: EPL-2.0

const URL_IN_TEXT_PATTERN = /[a-z][a-z0-9+.-]*:\/\/[^\s<>"']+/gi
const URL_USER_INFO_PATTERN = /^([a-z][a-z0-9+.-]*:\/\/)[^/?#]*@/i

function sanitizeErrorText (text: string): string {
  return text.replace(URL_IN_TEXT_PATTERN, (url) => {
    const query = url.indexOf('?')
    const fragment = url.indexOf('#')
    const end = Math.min(...[query, fragment].filter((index) => index >= 0), url.length)
    return url.slice(0, end).replace(URL_USER_INFO_PATTERN, '$1')
  })
}

function isError (error: unknown): error is Error {
  if (error instanceof Error) return true
  if (typeof error !== 'object' || error === null) return false
  const value = error as { name?: unknown, message?: unknown }
  return typeof value.name === 'string' && typeof value.message === 'string'
}

function errorDetails (error: unknown, seen: Set<Error>): Record<string, unknown> {
  if (!isError(error)) {
    const message = typeof error === 'object' && error !== null ? '[object Object]' : String(error)
    return { message: sanitizeErrorText(message) }
  }

  seen.add(error)
  const result: Record<string, unknown> = {
    name: sanitizeErrorText(error.name),
    message: sanitizeErrorText(error.message)
  }
  const code = (error as { code?: unknown }).code
  if (typeof code === 'string' || typeof code === 'number') result.code = code

  const cause = (error as { cause?: unknown }).cause
  if (cause !== undefined) {
    result.cause = isError(cause) && seen.has(cause) ? '[Circular]' : errorDetails(cause, seen)
  }
  return result
}

export function getSafeErrorDetails (error: unknown): Record<string, unknown> {
  return errorDetails(error, new Set<Error>())
}
