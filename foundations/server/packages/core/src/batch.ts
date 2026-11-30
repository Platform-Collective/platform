// SPDX-License-Identifier: EPL-2.0

import {
  BATCH_LIMITS,
  type BatchLimits,
  type BatchOperationMap,
  type BatchResult,
  type BatchStepResult,
  type Class,
  type Doc,
  type DocumentQuery,
  type FindOptions,
  type FindResult,
  type Hierarchy,
  type Ref
} from '@hcengineering/core'

import type { ClientSessionCtx, Session } from './types'

type BatchValue = BatchOperationMap[keyof BatchOperationMap]['value']
type StepValues = ReadonlyMap<string, BatchValue>
type Identifier = (values: StepValues) => string

export class BatchError extends Error {
  constructor (
    readonly code: 'invalidBatch' | 'tooLarge' | 'unsupportedOperationOrMode' | 'budgetExceeded',
    readonly step?: { id: string, index: number }
  ) {
    super(code)
  }
}

class DependencyFailed extends Error {}

export interface AuthorizedBatchStep {
  findAll: (
    objectClass: Ref<Class<Doc>>,
    query: DocumentQuery<Doc>,
    options: FindOptions<Doc>
  ) => Promise<FindResult<Doc>>
  signal: AbortSignal
}

export interface BatchPreparation {
  limits: Readonly<BatchLimits>
  hierarchy: Hierarchy
  identifier: (input: unknown) => Identifier
}

export interface PreparedBatchOperation {
  rows: number
  work: number
  reference: (path: readonly (string | number)[]) => ((value: BatchValue) => unknown) | undefined
  resolve: (values: StepValues) => {
    args: object
    execute: (ctx: AuthorizedBatchStep) => Promise<BatchValue>
  }
}

export interface BatchOperation {
  name: string
  prepare: (args: unknown, context: BatchPreparation) => PreparedBatchOperation
}

export type BatchRegistry = ReadonlyMap<string, BatchOperation>

export function registerBatchOperation (registry: Map<string, BatchOperation>, operation: BatchOperation): void {
  if (registry.has(operation.name)) throw new Error('Duplicate batch operation')
  registry.set(operation.name, operation)
}

interface PreparedStep {
  id: string
  index: number
  operation: PreparedBatchOperation
}

export function isBatchRecord (value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function isBatchIdentifier (value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= 256
}

export function validateBatch (
  input: unknown,
  registry: BatchRegistry,
  limits: Readonly<BatchLimits>,
  hierarchy: Hierarchy
): PreparedStep[] {
  if (
    !isBatchRecord(input) ||
    Object.keys(input).length !== 3 ||
    !Array.isArray(input.steps) ||
    input.steps.length === 0 ||
    !Object.hasOwn(input, 'mode') ||
    !Object.hasOwn(input, 'version')
  ) {
    throw new BatchError('invalidBatch')
  }
  if (input.version !== 1 || input.mode !== 'bestEffort') {
    throw new BatchError('unsupportedOperationOrMode')
  }
  if (input.steps.length > limits.steps) throw new BatchError('tooLarge')

  const previous = new Map<string, PreparedBatchOperation>()
  let references = 0
  let rows = 0
  let work = 0
  return input.steps.map((step: unknown, index: number): PreparedStep => {
    if (!isBatchRecord(step) || typeof step.id !== 'string' || !/^[\w-]{1,32}$/.test(step.id)) {
      throw new BatchError('invalidBatch')
    }
    const position = { id: step.id, index }
    if (Object.keys(step).length !== 3 || typeof step.op !== 'string' || !Object.hasOwn(step, 'args')) {
      throw new BatchError('invalidBatch', position)
    }
    if (previous.has(step.id)) throw new BatchError('invalidBatch', position)
    const handler = registry.get(step.op)
    if (handler === undefined) throw new BatchError('unsupportedOperationOrMode', position)

    let operation: PreparedBatchOperation
    try {
      operation = handler.prepare(step.args, {
        limits,
        hierarchy,
        identifier (value) {
          if (isBatchIdentifier(value)) return () => value
          if (
            !isBatchRecord(value) ||
            Object.keys(value).length !== 1 ||
            !Array.isArray(value.$ref) ||
            value.$ref.length < 2 ||
            value.$ref.length > 4
          ) {
            throw new BatchError('invalidBatch')
          }
          const [source, ...path]: unknown[] = value.$ref
          if (typeof source !== 'string' || !isReferencePath(path)) throw new BatchError('invalidBatch')
          const read = previous.get(source)?.reference(path)
          if (read === undefined) throw new BatchError('invalidBatch')
          if (++references > limits.references) throw new BatchError('tooLarge')
          return (values) => {
            const result = values.get(source)
            const id = result === undefined ? undefined : read(result)
            if (id == null) throw new DependencyFailed()
            if (!isBatchIdentifier(id)) throw new BatchError('budgetExceeded')
            return id
          }
        }
      })
    } catch (err) {
      if (err instanceof BatchError) throw new BatchError(err.code, position)
      throw err
    }
    rows += operation.rows
    work += operation.work
    if (rows > limits.totalRows || work > limits.work) throw new BatchError('tooLarge', position)
    previous.set(step.id, operation)
    return { ...position, operation }
  })
}

function isReferencePath (path: unknown[]): path is Array<string | number> {
  return path.every((key) => typeof key === 'string' || (Number.isSafeInteger(key) && Number(key) >= 0))
}

export interface BatchExecutionOptions {
  registry: BatchRegistry
  limits?: Readonly<BatchLimits>
  signal: AbortSignal
}

export async function executeBatch (
  session: Pick<Session, 'findAllRaw'>,
  ctx: ClientSessionCtx,
  input: unknown,
  { registry, limits = BATCH_LIMITS, signal }: BatchExecutionOptions
): Promise<BatchResult> {
  const steps = validateBatch(input, registry, limits, ctx.pipeline.context.hierarchy)
  const values = new Map<string, BatchValue>()
  const results: BatchStepResult[] = []
  // Reserve room for the envelope and a terminal status for every step.
  let outputBytes = Buffer.byteLength(JSON.stringify(steps.map(({ id, index }) => ({
    id,
    index,
    state: 'skipped',
    error: { code: 'dependencyFailed' }
  })))) + 64
  let expandedBytes = 0
  let stopped = false
  for (const { id, index, operation } of steps) {
    if (stopped) {
      results.push({ id, index, state: 'skipped', error: { code: 'notStarted' } })
      continue
    }
    try {
      if (signal.aborted) throw new BatchError('budgetExceeded')
      const { args, execute } = operation.resolve(values)
      expandedBytes += Buffer.byteLength(JSON.stringify(args))
      if (expandedBytes > limits.inputBytes) throw new BatchError('budgetExceeded')
      const value = await execute({
        findAll: async (objectClass, query, options) => await session.findAllRaw(ctx, objectClass, query, options),
        signal
      })
      const result: BatchStepResult = { id, index, state: 'ok', value }
      outputBytes += Buffer.byteLength(JSON.stringify(result)) + 1
      if (signal.aborted || outputBytes > limits.outputBytes) throw new BatchError('budgetExceeded')
      values.set(id, value)
      results.push(result)
    } catch (err) {
      if (err instanceof DependencyFailed) {
        results.push({ id, index, state: 'skipped', error: { code: 'dependencyFailed' } })
      } else {
        const code = signal.aborted || err instanceof BatchError ? 'budgetExceeded' : 'readFailed'
        results.push({ id, index, state: 'failed', error: { code } })
        stopped = true
      }
    }
  }
  return { outcome: results.every((result) => result.state === 'ok') ? 'completed' : 'partial', results }
}
