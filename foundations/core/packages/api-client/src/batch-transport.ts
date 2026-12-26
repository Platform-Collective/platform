// SPDX-License-Identifier: EPL-2.0

import { BATCH_LIMITS, concatLink } from '@hcengineering/core'

import {
  BatchClientError,
  checkRequest,
  record,
  snapshot,
  type BatchClient,
  type BatchOptions,
  type BatchRequest,
  type BatchResult,
  type BatchStep,
  type ReadLimits
} from './batch'

interface Capability {
  operations: ReadonlySet<string>
  limits: ReadLimits
}

const CAPABILITY_TTL_MS = 10000
const limitKeys = ['inputBytes', 'steps', 'references', 'inValues', 'listRows', 'totalRows', 'work'] as const

function readCapability (ping: unknown): Capability | undefined {
  if (!record(ping) || ping.pong !== true) throw new BatchClientError('unknown')
  const value = ping.batch
  if (!record(value) || value.version !== 1) return
  const { operations, limits } = value
  if (!Array.isArray(operations) || !record(limits)) throw new BatchClientError('unknown')
  const enabled = new Set<string>()
  for (const operation of operations as unknown[]) {
    if (
      record(operation) &&
      typeof operation.name === 'string' &&
      Array.isArray(operation.modes) &&
      operation.modes.includes('bestEffort') &&
      operation.classProfile === 'scalarProjection'
    ) {
      enabled.add(operation.name)
    }
  }
  const supportedLimits: ReadLimits = { ...BATCH_LIMITS }
  for (const key of limitKeys) {
    const limit = limits[key]
    if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1) throw new BatchClientError('unknown')
    supportedLimits[key] = Math.min(limit, BATCH_LIMITS[key])
  }
  return { operations: enabled, limits: supportedLimits }
}

function isProjection (value: unknown, fields: readonly string[]): boolean {
  return (
    record(value) &&
    Object.entries(value).every(
      ([key, scalar]) =>
        fields.includes(key) &&
        (scalar === null || typeof scalar === 'string' || typeof scalar === 'boolean' || Number.isFinite(scalar))
    )
  )
}

function isResult<Steps extends readonly BatchStep[]> (
  value: unknown,
  request: BatchRequest<Steps>
): value is BatchResult<Steps> {
  if (
    !record(value) ||
    (value.outcome !== 'completed' && value.outcome !== 'partial') ||
    !Array.isArray(value.results) ||
    value.results.length !== request.steps.length
  ) {
    return false
  }
  let partial = false
  const valid = value.results.every((item: unknown, index: number) => {
    const step = request.steps[index]
    if (!record(item) || item.index !== index || item.id !== step.id) return false
    if (item.state === 'ok' && record(item.value)) {
      const { select } = step.args
      if (step.op === 'core.findOne') return item.value.doc === null || isProjection(item.value.doc, select)
      const docs = item.value.docs
      return Array.isArray(docs) && docs.length <= step.args.limit && docs.every((doc) => isProjection(doc, select))
    }
    partial = true
    return (
      record(item.error) &&
      ((item.state === 'failed' && (item.error.code === 'readFailed' || item.error.code === 'budgetExceeded')) ||
        (item.state === 'skipped' && (item.error.code === 'dependencyFailed' || item.error.code === 'notStarted')))
    )
  })
  return valid && partial === (value.outcome === 'partial')
}

export function httpEndpoint (endpoint: string): string {
  return endpoint.replace(/^ws(s?):/i, 'http$1:')
}

async function rejectHttp (response: Response, posting: boolean): Promise<never> {
  const payload: unknown = await response.json().catch(() => undefined)
  const error = record(payload) && record(payload.error) ? payload.error : undefined
  const code = typeof error?.code === 'string' && /^[a-zA-Z]{1,40}$/.test(error.code) ? error.code : undefined
  const position = error?.step
  const step =
    record(position) &&
    typeof position.index === 'number' &&
    Number.isSafeInteger(position.index) &&
    position.index >= 0
      ? { index: position.index, id: typeof position.id === 'string' ? position.id : undefined }
      : undefined
  throw new BatchClientError(posting && response.status === 404 ? 'unsupported' : 'rejected', {
    status: response.status,
    code,
    step,
    retryAfter: response.headers.get('retry-after') ?? undefined
  })
}

export class BatchTransport implements BatchClient {
  private cached?: { endpoint: string, expires: number, capability?: Capability }
  private generation = 0
  private readonly closed = new AbortController()

  constructor (
    private readonly endpoint: () => string,
    private readonly workspace: string,
    private readonly token: string
  ) {}

  invalidate (): void {
    this.cached = undefined
    this.generation++
  }

  close (): void {
    this.closed.abort()
    this.invalidate()
  }

  readonly batch = async <Steps extends readonly BatchStep[]> (
    input: BatchRequest<Steps>,
    { signal: caller }: BatchOptions = {}
  ): Promise<BatchResult<Steps>> => {
    const wasCancelled = (): boolean => this.closed.signal.aborted || caller?.aborted === true
    const abortError = (): BatchClientError => new BatchClientError(wasCancelled() ? 'aborted' : 'unknown')
    if (wasCancelled()) throw abortError()
    const { request, body } = snapshot(input)
    const endpoint = httpEndpoint(this.endpoint())
    const generation = this.generation
    const deadline = AbortSignal.timeout(BATCH_LIMITS.durationMs)
    const signals = [deadline, this.closed.signal]
    if (caller !== undefined) signals.push(caller)
    const signal = AbortSignal.any(signals)
    const path = (route: 'ping' | 'batch'): string =>
      concatLink(endpoint, `/api/v1/${route}/${encodeURIComponent(this.workspace)}`)
    const headers = { Authorization: `Bearer ${this.token}` }

    const send = async (route: 'ping' | 'batch'): Promise<Response> => {
      try {
        signal.throwIfAborted()
        return await fetch(path(route), {
          method: route === 'ping' ? 'GET' : 'POST',
          headers: route === 'ping' ? headers : { ...headers, 'Content-Type': 'application/json' },
          body: route === 'ping' ? undefined : body,
          cache: 'no-store',
          redirect: 'error',
          signal
        })
      } catch {
        throw abortError()
      }
    }
    const json = async (response: Response): Promise<unknown> => {
      try {
        return await response.json()
      } catch {
        throw abortError()
      }
    }

    let cached = this.cached
    if (cached?.endpoint !== endpoint || cached.expires <= performance.now()) {
      const ping = await send('ping')
      if (!ping.ok) return await rejectHttp(ping, false)
      const capability = readCapability(await json(ping))
      cached = { endpoint, expires: performance.now() + CAPABILITY_TTL_MS, capability }
      if (generation === this.generation && !signal.aborted) this.cached = cached
    }
    if (signal.aborted) throw abortError()
    if (generation !== this.generation) throw new BatchClientError('aborted')
    const capability = cached.capability
    if (capability === undefined || request.steps.some((step) => !capability.operations.has(step.op))) {
      throw new BatchClientError('unsupported', { code: 'unsupportedOperationOrMode' })
    }
    checkRequest(request, body, capability.limits)

    const response = await send('batch')
    if (!response.ok) {
      if (response.status === 404 && generation === this.generation) this.cached = undefined
      return await rejectHttp(response, true)
    }
    const result = await json(response)
    if (!isResult(result, request)) throw new BatchClientError('unknown')
    return result
  }
}
