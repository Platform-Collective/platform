// SPDX-License-Identifier: EPL-2.0
import type { Blob, Ref } from '@hcengineering/core'
import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'
import {
  createMarkupPersistence,
  createTransactionState,
  runCreateTransaction,
  type CreateFinalizer
} from '../createRetry'
import presentation from '../plugin'

function finalizer (): CreateFinalizer & jest.Mock {
  return Object.assign(jest.fn(), {
    cancelBeforeCommit: jest.fn(),
    markCommitUncertain: jest.fn()
  })
}

describe('markup persistence', () => {
  it('reuses the same blob across retries and updates changed content', async () => {
    const reference = 'description' as Ref<Blob>
    const create = jest.fn(async () => reference)
    const update = jest.fn(async () => {})
    const persistence = createMarkupPersistence(create, update)

    expect(persistence.reference).toBeNull()
    await expect(persistence.save('first')).resolves.toBe(reference)
    await expect(persistence.save('first')).resolves.toBe(reference)
    expect(create).toHaveBeenCalledTimes(1)
    expect(update).not.toHaveBeenCalled()

    await expect(persistence.save('updated')).resolves.toBe(reference)
    expect(create).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledWith('updated')
  })
})

describe('create transaction lifecycle', () => {
  it('allows retry after a definite pre-commit failure', async () => {
    const state = createTransactionState()
    const first = finalizer()
    const second = finalizer()
    const commit = jest.fn().mockResolvedValue({ result: true })
    const extend = jest.fn().mockRejectedValueOnce(new Error('preparation')).mockResolvedValue(undefined)
    const committed = jest.fn()
    const prepare = jest
      .fn()
      .mockImplementationOnce(async () => ({ context: 'first', finalize: first, commit }))
      .mockImplementationOnce(async () => ({ context: 'second', finalize: second, commit }))
    const execute = async (): Promise<void> => {
      await runCreateTransaction({
        state,
        prepare,
        extend,
        committed
      })
    }

    await expect(execute()).rejects.toThrow('preparation')
    expect(first.cancelBeforeCommit).toHaveBeenCalledTimes(1)
    expect(commit).not.toHaveBeenCalled()
    await execute()
    expect(commit).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
    expect(committed).toHaveBeenCalledTimes(1)
    expect(state.creationCommitted).toBe(true)
  })

  const missingResult: unknown = {}
  it.each([
    ['lost response', async () => await Promise.reject(new Error('response lost'))],
    ['timeout', async () => await Promise.reject(new Error('request timed out'))],
    ['missing result', async () => await Promise.resolve(missingResult as { result: boolean })]
  ] as const)('blocks replay after an ambiguous commit outcome (%s)', async (_label, commit) => {
    const state = createTransactionState()
    const finalize = finalizer()
    const prepare = jest.fn(async () => ({ context: undefined, finalize, commit }))
    const execute = async (): Promise<void> => {
      await runCreateTransaction({
        state,
        prepare,
        extend: jest.fn().mockResolvedValue(undefined),
        committed: jest.fn()
      })
    }

    await expect(execute()).rejects.toMatchObject({
      status: { code: presentation.status.CreateOutcomeUnknown }
    })
    expect(state.commitUncertain).toBe(true)
    expect(finalize.markCommitUncertain).toHaveBeenCalledTimes(1)
    await expect(execute()).rejects.toMatchObject({
      status: { code: presentation.status.CreateOutcomeUnknown }
    })
    expect(prepare).toHaveBeenCalledTimes(1)
  })

  it.each([platform.status.Forbidden, platform.status.Unauthorized, platform.status.BadRequest])(
    'preserves the server rejection %s and permits another attempt',
    async (code) => {
      const state = createTransactionState()
      const finalize = finalizer()
      const rejection = new PlatformError(new Status(Severity.ERROR, code, {}))
      const commit = jest.fn().mockRejectedValueOnce(rejection).mockResolvedValueOnce({ result: true })
      const execute = async (): Promise<void> => {
        await runCreateTransaction({
          state,
          prepare: async () => ({ context: undefined, finalize, commit }),
          extend: jest.fn().mockResolvedValue(undefined),
          committed: jest.fn()
        })
      }

      await expect(execute()).rejects.toBe(rejection)
      expect(finalize.cancelBeforeCommit).toHaveBeenCalledTimes(1)
      expect(finalize.markCommitUncertain).not.toHaveBeenCalled()
      await expect(execute()).resolves.toBeUndefined()
      expect(commit).toHaveBeenCalledTimes(2)
    }
  )

  it('latches successful persistence before finalization', async () => {
    const state = createTransactionState()
    const finalize = finalizer()
    finalize.mockImplementation(() => {
      throw new Error('draft cleanup failed')
    })
    const execute = async (): Promise<void> => {
      await runCreateTransaction({
        state,
        prepare: async () => ({
          context: undefined,
          finalize,
          commit: jest.fn().mockResolvedValue({ result: true })
        }),
        extend: jest.fn().mockResolvedValue(undefined),
        committed: jest.fn()
      })
    }

    await expect(execute()).rejects.toThrow('draft cleanup failed')
    expect(state.creationCommitted).toBe(true)
    await expect(execute()).rejects.toMatchObject({
      status: { code: presentation.status.CreateAlreadyCommitted }
    })
    expect(finalize).toHaveBeenCalledTimes(1)
  })

  it('keeps a negative commit result retryable', async () => {
    const state = createTransactionState()
    const finalize = finalizer()
    await expect(
      runCreateTransaction({
        state,
        prepare: async () => ({
          context: undefined,
          finalize,
          commit: async () => ({ result: false })
        }),
        extend: jest.fn().mockResolvedValue(undefined),
        committed: jest.fn()
      })
    ).rejects.toMatchObject({ status: { code: presentation.status.CreateNotCommitted } })
    expect(finalize.cancelBeforeCommit).toHaveBeenCalledTimes(1)
    expect(state.commitUncertain).toBe(false)
    expect(state.creationCommitted).toBe(false)
  })
})
