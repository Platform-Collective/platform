import { uncompress } from 'snappyjs'

export class RateLimitError extends Error {
  constructor (readonly deadlineExceeded: boolean = false) {
    super('rate-limit')
  }
}

interface RetryOptions {
  retry?: boolean
  rateLimitRetryDeadline?: number
}

export async function withRetry<T> (
  fn: () => Promise<T>,
  ignoreAttemptCheck?: (err: any) => boolean,
  options?: RetryOptions
): Promise<T> {
  const maxRetries = 3
  const rateLimitRetryDeadline = options?.rateLimitRetryDeadline
  let attempt = 0
  for (;;) {
    try {
      return await fn()
    } catch (err: unknown) {
      if (err instanceof RateLimitError && err.deadlineExceeded) throw err
      if (rateLimitRetryDeadline !== undefined && ignoreAttemptCheck?.(err) === true) {
        if (Date.now() >= rateLimitRetryDeadline) throw err
        continue
      }
      if (options?.retry === false || attempt === maxRetries - 1) throw err
      // Some callers already wait for the server's requested delay.
      if (ignoreAttemptCheck?.(err) !== true) {
        await new Promise((resolve) => setTimeout(resolve, Math.pow(2, attempt) * 100))
      }
      attempt++
    }
  }
}

function rpcJSONReceiver (key: string, value: any): any {
  if (typeof value === 'object' && value !== null) {
    if (value.dataType === 'TotalArray') {
      return Object.assign(value.value, { total: value.total, lookupMap: value.lookupMap })
    }
  }
  return value
}

export async function extractJson<T> (response: Response): Promise<any> {
  const encoding = response.headers.get('content-encoding')
  if (encoding === 'snappy') {
    const buffer = await response.arrayBuffer()
    const decompressed = uncompress(buffer)
    const decoder = new TextDecoder()
    const jsonString = decoder.decode(decompressed)
    return JSON.parse(jsonString, rpcJSONReceiver) as T
  }
  const jsonString = await response.text()
  return JSON.parse(jsonString, rpcJSONReceiver) as T
}
