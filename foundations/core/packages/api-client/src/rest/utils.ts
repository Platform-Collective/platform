//
// SPDX-License-Identifier: EPL-2.0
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

import { PlatformError, unknownError } from '@hcengineering/platform'
import { uncompress } from 'snappyjs'

/** HTTP failure with optional metadata for callers and adapters. @public */
export class RestHttpError extends PlatformError<Record<string, unknown>> {
  readonly httpStatus?: number
  retryAfterMs?: number
  outcomeUnknown?: boolean
  rejectedBeforeWrite?: boolean

  constructor (httpStatus?: number, message = httpStatus === undefined ? 'HTTP error' : `HTTP error ${httpStatus}`) {
    super(unknownError(message))
    this.name = 'RestHttpError'
    this.message = message
    this.httpStatus = httpStatus
  }
}

export class RateLimitError extends RestHttpError {
  constructor (
    retryAfterMs: number,
    readonly deadlineExceeded: boolean
  ) {
    super(429, 'rate-limit')
    this.retryAfterMs = retryAfterMs
    this.rejectedBeforeWrite = true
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
