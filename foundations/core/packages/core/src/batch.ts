// SPDX-License-Identifier: EPL-2.0

/** A reference to an explicitly selected identifier in an earlier step. */
export interface BatchReference {
  $ref: [stepId: string, 'doc', field: string] | [stepId: string, 'docs', index: number, field: string]
}

export interface BatchFindArgs {
  class: string
  where: { _id: string | BatchReference | { $in: Array<string | BatchReference> } }
  select: string[]
}

export interface BatchFindAllArgs extends BatchFindArgs {
  limit: number
}

export interface BatchOperationMap {
  'core.findOne': { args: BatchFindArgs, value: { doc: BatchDocument | null } }
  'core.findAll': { args: BatchFindAllArgs, value: { docs: BatchDocument[] } }
}

export type BatchDocument = Record<string, string | number | boolean | null>

export interface BatchStep<Op extends keyof BatchOperationMap = keyof BatchOperationMap> {
  id: string
  op: Op
  args: BatchOperationMap[Op]['args']
}

export interface BatchRequest {
  version: 1
  mode: 'bestEffort'
  steps: Array<{ [Op in keyof BatchOperationMap]: BatchStep<Op> }[keyof BatchOperationMap]>
}

export type BatchStepResult =
  | { id: string, index: number, state: 'ok', value: BatchOperationMap[keyof BatchOperationMap]['value'] }
  | { id: string, index: number, state: 'failed', error: { code: 'readFailed' | 'budgetExceeded' } }
  | { id: string, index: number, state: 'skipped', error: { code: 'dependencyFailed' | 'notStarted' } }

export interface BatchResult {
  outcome: 'completed' | 'partial'
  results: BatchStepResult[]
}

export interface BatchLimits {
  inputBytes: number
  outputBytes: number
  steps: number
  references: number
  inValues: number
  listRows: number
  totalRows: number
  readAttempts: number
  work: number
  workPerAccountWorkspace: number
  workWindowMs: number
  durationMs: number
  activePerAccount: number
  activeTotal: number
}

export const BATCH_LIMITS: Readonly<BatchLimits> = {
  inputBytes: 64 * 1024,
  outputBytes: 64 * 1024,
  steps: 8,
  references: 16,
  inValues: 32,
  listRows: 32,
  totalRows: 64,
  readAttempts: 96,
  work: 96,
  workPerAccountWorkspace: 192,
  workWindowMs: 30000,
  durationMs: 5000,
  activePerAccount: 2,
  activeTotal: 16
}
