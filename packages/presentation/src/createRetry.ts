// SPDX-License-Identifier: EPL-2.0
import { PlatformError, Severity, Status, type StatusCode } from '@hcengineering/platform'
import type { Blob, Markup, Ref } from '@hcengineering/core'
import presentation from './plugin'

export interface MarkupPersistence {
  readonly reference: Ref<Blob> | null
  save: (markup: Markup) => Promise<Ref<Blob>>
}

export function createMarkupPersistence (
  create: (markup: Markup) => Promise<Ref<Blob>>,
  update: (markup: Markup) => Promise<void>
): MarkupPersistence {
  let reference: Ref<Blob> | null = null
  let savedMarkup: Markup | undefined
  return {
    get reference () {
      return reference
    },
    save: async (markup) => {
      if (reference === null) {
        reference = await create(markup)
      } else if (savedMarkup !== markup) {
        await update(markup)
      }
      savedMarkup = markup
      return reference
    }
  }
}

export interface CreateTransactionState {
  creating: boolean
  commitUncertain: boolean
  creationCommitted: boolean
}

export interface CreateFinalizer {
  (): void
  cancelBeforeCommit: () => void
  markCommitUncertain: () => void
}

export interface CreatePreparation<T> {
  context: T
  finalize: CreateFinalizer
  commit: () => Promise<{ result: boolean }>
}

export interface CreateTransactionOptions<T> {
  state: CreateTransactionState
  prepare: () => Promise<CreatePreparation<T>>
  extend: (context: T) => Promise<void>
  committed: () => void
}

export function createTransactionState (): CreateTransactionState {
  return { creating: false, commitUncertain: false, creationCommitted: false }
}

function createError (code: StatusCode): PlatformError<Record<string, unknown>> {
  return new PlatformError(new Status(Severity.ERROR, code, {}))
}

export async function runCreateTransaction<T> (options: CreateTransactionOptions<T>): Promise<void> {
  const { state } = options
  if (state.creationCommitted) throw createError(presentation.status.CreateAlreadyCommitted)
  if (state.commitUncertain) throw createError(presentation.status.CreateOutcomeUnknown)
  if (state.creating) return
  state.creating = true
  try {
    const { context, finalize, commit } = await options.prepare()
    try {
      await options.extend(context)
    } catch (error) {
      finalize.cancelBeforeCommit()
      throw error
    }
    let result: { result: boolean }
    try {
      result = await commit()
    } catch (error) {
      state.commitUncertain = true
      finalize.markCommitUncertain()
      throw error
    }
    if (!result.result) {
      finalize.cancelBeforeCommit()
      throw createError(presentation.status.CreateNotCommitted)
    }
    state.creationCommitted = true
    finalize()
    options.committed()
  } finally {
    state.creating = false
  }
}
