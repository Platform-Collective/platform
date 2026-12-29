//
// Copyright © 2026 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// SPDX-License-Identifier: EPL-2.0
//

import { loginOrSignUpWithProvider } from '@hcengineering/account'

import { handleProviderAuth, ProviderAuthenticationHookError } from '../utils'

jest.mock('@hcengineering/account', () => ({
  joinWithProvider: jest.fn(),
  loginOrSignUpWithProvider: jest.fn()
}))

describe('handleProviderAuth', () => {
  test('propagates post-authentication failures instead of reporting a generic authentication failure', async () => {
    const measureCtx = { info: jest.fn(), error: jest.fn() } as any
    const syncFailure = new Error('workspace synchronization unavailable')
    ;(loginOrSignUpWithProvider as jest.Mock).mockResolvedValue({ account: 'account-id', token: 'token' })

    await expect(
      handleProviderAuth(
        measureCtx,
        {} as any,
        {},
        'https://front.example',
        'openid',
        undefined,
        undefined,
        'person@example.com',
        'Person',
        'Example',
        {} as any,
        false,
        undefined,
        async () => {
          throw syncFailure
        }
      )
    ).rejects.toEqual(expect.objectContaining({ cause: syncFailure, name: ProviderAuthenticationHookError.name }))

    expect(measureCtx.error).not.toHaveBeenCalled()
  })

  test('runs account changes and the OIDC synchronization hook in one transaction', async () => {
    const measureCtx = { info: jest.fn(), error: jest.fn() } as any
    const transactionDb = { transactionActive: true }
    const transaction = jest.fn(async (operation) => await operation(transactionDb))
    const db = { transaction }
    const onAuthenticated = jest.fn(async () => {})
    ;(loginOrSignUpWithProvider as jest.Mock).mockResolvedValue({ account: 'account-id', token: 'token' })

    const sessionOptions = { exp: 123, authMethod: 'oidc' as const }
    await handleProviderAuth(
      measureCtx,
      db as any,
      {},
      'https://front.example',
      'openid',
      undefined,
      undefined,
      'person@example.com',
      'Person',
      'Example',
      {} as any,
      false,
      sessionOptions,
      onAuthenticated
    )

    expect(transaction).toHaveBeenCalledTimes(1)
    expect(onAuthenticated).toHaveBeenCalledWith(expect.anything(), transactionDb)
    expect(loginOrSignUpWithProvider).toHaveBeenCalledWith(
      measureCtx,
      transactionDb,
      null,
      'person@example.com',
      'Person',
      'Example',
      {},
      false,
      sessionOptions
    )
  })

  test('rethrows transactional authentication failures so the outer database retry can rerun the login', async () => {
    jest.clearAllMocks()
    const measureCtx = { info: jest.fn(), error: jest.fn() } as any
    const transactionDb = { transactionActive: true }
    const serializationError = Object.assign(new Error('serialization failure'), { code: '40001' })
    const transaction = jest.fn(async (operation) => {
      try {
        return await operation(transactionDb)
      } catch (err: any) {
        if (err.code !== '40001') throw err
        return await operation(transactionDb)
      }
    })
    const onAuthenticated = jest.fn(async () => {})
    ;(loginOrSignUpWithProvider as jest.Mock)
      .mockRejectedValueOnce(serializationError)
      .mockResolvedValue({ account: 'account-id', token: 'token' })

    const result = await handleProviderAuth(
      measureCtx,
      { transaction } as any,
      {},
      'https://front.example',
      'openid',
      undefined,
      undefined,
      'person@example.com',
      'Person',
      'Example',
      {} as any,
      false,
      undefined,
      onAuthenticated
    )

    expect(result).toContain('/login/auth?')
    expect(transaction).toHaveBeenCalledTimes(1)
    expect(loginOrSignUpWithProvider).toHaveBeenCalledTimes(2)
    expect(onAuthenticated).toHaveBeenCalledTimes(1)
  })

  test.each([
    ['a serialization error code', Object.assign(new Error('could not serialize access'), { code: '40001' })],
    ['a restart message', new Error('restart transaction: TransactionRetryWithProtoRefreshError: RETRY_SERIALIZABLE')]
  ])('lets the database retry a login whose role synchronization hit %s', async (_name, conflict) => {
    jest.clearAllMocks()
    const measureCtx = { info: jest.fn(), error: jest.fn() } as any
    const transactionDb = { transactionActive: true }
    // Mirrors the retry predicate of PostgresAccountDB.withRetry
    const isRetryable = (err: any): boolean =>
      err?.code === '40001' || String(err?.message ?? '').includes('RETRY_SERIALIZABLE')
    const transaction = jest.fn(async (operation) => {
      for (let attempt = 1; ; attempt++) {
        try {
          return await operation(transactionDb)
        } catch (err: any) {
          if (!isRetryable(err) || attempt >= 3) throw err
        }
      }
    })
    const onAuthenticated = jest.fn().mockRejectedValueOnce(conflict).mockResolvedValue(undefined)
    ;(loginOrSignUpWithProvider as jest.Mock).mockResolvedValue({ account: 'account-id', token: 'token' })

    const result = await handleProviderAuth(
      measureCtx,
      { transaction } as any,
      {},
      'https://front.example',
      'openid',
      undefined,
      undefined,
      'person@example.com',
      'Person',
      'Example',
      {} as any,
      false,
      undefined,
      onAuthenticated
    )

    expect(result).toContain('/login/auth?')
    expect(loginOrSignUpWithProvider).toHaveBeenCalledTimes(2)
    expect(onAuthenticated).toHaveBeenCalledTimes(2)
  })

  test('keeps the cause, code and message of a hook failure on the wrapper', () => {
    const conflict = Object.assign(new Error('RETRY_SERIALIZABLE'), { code: '40001' })
    const wrapped = new ProviderAuthenticationHookError(conflict)

    expect(wrapped.cause).toBe(conflict)
    expect(wrapped.code).toBe('40001')
    expect(wrapped.message).toContain('RETRY_SERIALIZABLE')
  })
})
