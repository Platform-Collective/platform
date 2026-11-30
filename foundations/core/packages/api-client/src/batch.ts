// SPDX-License-Identifier: EPL-2.0

import {
  BATCH_LIMITS,
  type BatchFindArgs,
  type BatchOperationMap,
  type BatchReference,
  type BatchStepResult
} from '@hcengineering/core'

type Operation = keyof BatchOperationMap
type IdentifierField = '_id' | '_class' | 'space'
type ReadArgs = Omit<BatchFindArgs, 'select' | 'where'> & {
  readonly select: readonly string[]
  readonly where: { readonly _id: string | BatchReference | { readonly $in: readonly (string | BatchReference)[] } }
}

/** A supported batch operation with its read arguments. */
export type BatchStep = {
  [Op in Operation]: {
    readonly id: string
    readonly op: Op
    readonly args: ReadArgs & (Op extends 'core.findAll' ? { readonly limit: number } : Record<never, never>)
  }
}[Operation]

export interface BatchRequest<Steps extends readonly BatchStep[] = readonly BatchStep[]> {
  readonly version: 1
  readonly mode: 'bestEffort'
  readonly steps: Steps
}

interface SuccessfulStep<Step extends BatchStep> {
  id: Step['id']
  index: number
  state: 'ok'
  value: BatchOperationMap[Step['op']]['value']
}

type StepFailure<Step extends BatchStep> = Exclude<BatchStepResult, { state: 'ok' }> & { id: Step['id'] }

/** A completed batch contains only successful steps. A partial batch may also contain failed or skipped steps. */
export type BatchResult<Steps extends readonly BatchStep[] = readonly BatchStep[]> =
  | { outcome: 'completed', results: { [Index in keyof Steps]: SuccessfulStep<Steps[Index]> } }
  | {
      outcome: 'partial'
      results: { [Index in keyof Steps]: SuccessfulStep<Steps[Index]> | StepFailure<Steps[Index]> }
    }

export interface BatchOptions {
  signal?: AbortSignal
}

export interface BatchClient {
  batch: <Steps extends readonly BatchStep[]>(
    request: BatchRequest<Steps>,
    options?: BatchOptions
  ) => Promise<BatchResult<Steps>>
}

export class BatchClientError extends Error {
  constructor (
    readonly kind: 'invalid' | 'unsupported' | 'rejected' | 'aborted' | 'unknown',
    readonly details: {
      status?: number
      code?: string
      retryAfter?: string
      step?: { index: number, id?: string }
    } = {}
  ) {
    super(details.code ?? kind)
    this.name = 'BatchClientError'
  }
}

type ReferencePath<Step extends BatchStep> = Step extends BatchStep
  ? Step['op'] extends 'core.findAll'
    ? [Step['id'], 'docs', number, Extract<IdentifierField, Step['args']['select'][number]>]
    : [Step['id'], 'doc', Extract<IdentifierField, Step['args']['select'][number]>]
  : never

export interface ReadLimits {
  inputBytes: number
  steps: number
  references: number
  inValues: number
  listRows: number
  totalRows: number
  work: number
}

export function record (value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const idFields: ReadonlySet<string> = new Set<IdentifierField>(['_id', '_class', 'space'])
const encoder = new TextEncoder()
const builtBodies = new WeakMap<object, string>()

function invalid (code = 'invalidBatch'): never {
  throw new BatchClientError('invalid', { code })
}

function checkReference (value: unknown, previous: ReadonlyMap<string, BatchStep>): void {
  if (typeof value === 'string' && value.length > 0 && encoder.encode(value).length <= 256) return
  if (!record(value) || Object.keys(value).length !== 1 || !Array.isArray(value.$ref)) invalid()
  const [id, container, key, listField]: unknown[] = value.$ref
  const source = typeof id === 'string' ? previous.get(id) : undefined
  const field = container === 'doc' ? key : listField
  if (
    source === undefined ||
    typeof field !== 'string' ||
    !idFields.has(field) ||
    !source.args.select.includes(field)
  ) {
    invalid()
  }
  if (source.op === 'core.findOne' && container === 'doc' && value.$ref.length === 3) return
  if (
    source.op === 'core.findAll' &&
    container === 'docs' &&
    value.$ref.length === 4 &&
    typeof key === 'number' &&
    Number.isSafeInteger(key) &&
    key >= 0 &&
    key < source.args.limit
  ) {
    return
  }
  invalid()
}

export function checkRequest (request: BatchRequest, body: string, limits: ReadLimits): void {
  if (!Array.isArray(request.steps) || request.steps.length === 0) invalid()
  if (request.version !== 1 || request.mode !== 'bestEffort') {
    throw new BatchClientError('unsupported', { code: 'unsupportedOperationOrMode' })
  }
  if (request.steps.length > limits.steps || encoder.encode(body).length > limits.inputBytes) invalid('tooLarge')
  const previous = new Map<string, BatchStep>()
  let references = 0
  let rows = 0
  let work = 0
  for (const step of request.steps as readonly BatchStep[]) {
    if (!record(step) || typeof step.id !== 'string' || !/^[\w-]{1,32}$/.test(step.id) || previous.has(step.id)) {
      invalid()
    }
    if (Object.keys(step).length !== 3 || typeof step.op !== 'string' || !Object.hasOwn(step, 'args')) invalid()
    if (step.op !== 'core.findOne' && step.op !== 'core.findAll') {
      throw new BatchClientError('unsupported', { code: 'unsupportedOperationOrMode' })
    }
    const { args } = step
    if (
      !record(args) ||
      typeof args.class !== 'string' ||
      args.class.length === 0 ||
      encoder.encode(args.class).length > 256 ||
      !record(args.where) ||
      Object.keys(args.where).length !== 1 ||
      !Array.isArray(args.select) ||
      args.select.length === 0 ||
      args.select.length > 8 ||
      new Set(args.select).size !== args.select.length ||
      !args.select.every(
        (field: unknown) =>
          typeof field === 'string' &&
          /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(field) &&
          field !== 'prototype' &&
          !Object.hasOwn(Object.prototype, field)
      ) ||
      Object.keys(args).length !== (step.op === 'core.findAll' ? 4 : 3)
    ) {
      invalid()
    }
    const limit = step.op === 'core.findAll' ? step.args.limit : 1
    const filter = args.where._id
    const inclusion = record(filter) && Object.hasOwn(filter, '$in')
    if (inclusion && (Object.keys(filter).length !== 1 || !Array.isArray(filter.$in))) invalid()
    const ids: readonly unknown[] = inclusion ? (filter.$in as readonly unknown[]) : [filter]
    if (!Number.isSafeInteger(limit) || limit < 1 || ids.length === 0) invalid()
    if (limit > limits.listRows || ids.length > limits.inValues) invalid('tooLarge')
    for (const id of ids) {
      checkReference(id, previous)
      if (typeof id !== 'string') references++
    }
    rows += Math.min(limit, ids.length)
    work += step.op === 'core.findAll' ? limit + ids.length : ids.length
    if (references > limits.references || rows > limits.totalRows || work > limits.work) invalid('tooLarge')
    previous.set(step.id, step)
  }
}

export function snapshot<Steps extends readonly BatchStep[]> (
  request: BatchRequest<Steps>
): { request: BatchRequest<Steps>, body: string } {
  const existing = builtBodies.get(request)
  if (existing !== undefined) return { request, body: existing }
  let body: string
  try {
    body = JSON.stringify(request)
  } catch {
    invalid()
  }
  if (typeof body !== 'string') invalid()
  if (encoder.encode(body).length > BATCH_LIMITS.inputBytes) invalid('tooLarge')
  const copy: unknown = JSON.parse(body)
  if (
    !record(copy) ||
    Object.keys(copy).length !== 3 ||
    !Object.hasOwn(copy, 'version') ||
    !Object.hasOwn(copy, 'mode')
  ) {
    invalid()
  }
  const parsed = copy as unknown as BatchRequest<Steps>
  checkRequest(parsed, body, BATCH_LIMITS)
  return { request: parsed, body }
}

/** An immutable builder whose references are limited to selected identifiers from earlier steps. */
export class BatchBuilder<Steps extends readonly BatchStep[] = readonly []> {
  private constructor (
    private readonly mode: 'bestEffort',
    private readonly steps: Steps
  ) {}

  static create (mode: 'bestEffort'): BatchBuilder {
    return new BatchBuilder(mode, [])
  }

  step<const Id extends string, const Op extends Operation, const Args extends Extract<BatchStep, { op: Op }>['args']> (
    id: Id extends Steps[number]['id'] ? never : Id,
    op: Op,
    args: Args
  ): BatchBuilder<readonly [...Steps, { readonly id: Id, readonly op: Op, readonly args: Args } & BatchStep]> {
    return new BatchBuilder(this.mode, [...this.steps, { id, op, args } as { id: Id, op: Op, args: Args } & BatchStep])
  }

  ref (...path: ReferencePath<Steps[number]>): BatchReference {
    return { $ref: path }
  }

  build (): BatchRequest<Steps> {
    const { request, body } = snapshot({ version: 1, mode: this.mode, steps: this.steps })
    // Validation above bounds the shape and depth of this JSON snapshot.
    for (const step of request.steps) {
      const id = step.args.where._id
      const values = typeof id !== 'string' && '$in' in id ? Object.freeze(id.$in) : [id]
      for (const value of values) {
        if (typeof value !== 'string' && '$ref' in value) Object.freeze(value.$ref)
        if (typeof value !== 'string') Object.freeze(value)
      }
      Object.freeze(id)
      Object.freeze(step.args.select)
      Object.freeze(step.args.where)
      Object.freeze(step.args)
      Object.freeze(step)
    }
    Object.freeze(request.steps)
    Object.freeze(request)
    builtBodies.set(request, body)
    return request
  }
}

export function batchBuilder (mode: 'bestEffort' = 'bestEffort'): BatchBuilder {
  return BatchBuilder.create(mode)
}
