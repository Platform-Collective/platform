// SPDX-License-Identifier: EPL-2.0

import { type AccountDB, getAccountDB } from '@hcengineering/account'
import { registerProviders } from '@hcengineering/auth-providers'
import { MeasureMetricsContext } from '@hcengineering/core'
import { Server } from 'http'
import Koa from 'koa'

import { serveAccount } from '../index'
import { migrateFromOldAccounts } from '../migration/migration'

jest.mock('@hcengineering/account', () => ({
  __esModule: true,
  ...jest.requireActual('@hcengineering/account'),
  getAccountDB: jest.fn()
}))
jest.mock('@hcengineering/auth-providers', () => ({ registerProviders: jest.fn() }))
jest.mock('../migration/migration', () => ({ migrateFromOldAccounts: jest.fn() }))

const db = {} as AccountDB
const closeDb = jest.fn()
const failure = new Error('migration failed')
const ctx = new MeasureMetricsContext('account-startup', {})

beforeEach(() => {
  jest.replaceProperty(process, 'env', {
    ...process.env,
    DB_URL: 'postgresql://localhost/account',
    OLD_ACCOUNTS_URL: 'mongodb://localhost/legacy',
    SERVER_SECRET: 'test',
    TRANSACTOR_URL: 'ws://localhost:3333'
  })
  delete process.env.QUEUE_CONFIG
  jest.mocked(getAccountDB).mockResolvedValue([db, closeDb])
  jest.spyOn(Koa.prototype, 'listen').mockReturnValue(new Server())
  jest.spyOn(process, 'on').mockReturnValue(process)
  jest.spyOn(console, 'log').mockImplementation(() => {})
  jest.useFakeTimers()
})

afterEach(() => {
  jest.restoreAllMocks()
  jest.clearAllMocks()
  jest.useRealTimers()
})

it.each(['postgresql://localhost/account', 'mongodb://localhost/account'])(
  'keeps HTTP and providers closed if migration fails for %s',
  async (url) => {
    process.env.DB_URL = url
    process.env.PROCEED_V7_MONGO = 'true'
    let failMigration: (error: Error) => void = () => {}
    jest.mocked(migrateFromOldAccounts).mockReturnValue(
      new Promise((resolve, reject) => {
        failMigration = reject
      })
    )
    const starting = serveAccount(ctx, {})

    expect(Koa.prototype.listen).not.toHaveBeenCalled()
    expect(registerProviders).not.toHaveBeenCalled()
    failMigration(failure)
    await expect(starting).rejects.toBe(failure)
    expect(migrateFromOldAccounts).toHaveBeenCalledWith(process.env.OLD_ACCOUNTS_URL, db, process.env.OLD_ACCOUNTS_NS)
    expect(Koa.prototype.listen).not.toHaveBeenCalled()
    expect(registerProviders).not.toHaveBeenCalled()
    expect(closeDb).toHaveBeenCalledTimes(1)
  }
)

it('rejects startup and closes the database when the server cannot bind', async () => {
  delete process.env.OLD_ACCOUNTS_URL
  const server = new Server()
  const bindError = Object.assign(new Error('address already in use'), { code: 'EADDRINUSE' })
  jest.mocked(Koa.prototype.listen).mockImplementation(() => {
    void Promise.resolve().then(() => {
      if (server.listenerCount('error') > 0) server.emit('error', bindError)
    })
    return server
  })

  await expect(Promise.resolve().then(async () => await serveAccount(ctx, {}))).rejects.toBe(bindError)
  expect(closeDb).toHaveBeenCalledTimes(1)
})

it('registers providers and begins listening after a successful migration', async () => {
  const server = new Server()
  jest.mocked(migrateFromOldAccounts).mockResolvedValue(undefined)
  jest.mocked(Koa.prototype.listen).mockImplementation(() => {
    expect(migrateFromOldAccounts).toHaveBeenCalledTimes(1)
    void Promise.resolve().then(() => server.emit('listening'))
    return server
  })
  const starting = serveAccount(ctx, {})

  expect(Koa.prototype.listen).not.toHaveBeenCalled()
  expect(registerProviders).not.toHaveBeenCalled()
  await expect(starting).resolves.toBeUndefined()
  expect(Koa.prototype.listen).toHaveBeenCalledTimes(1)
  expect(registerProviders).toHaveBeenCalledTimes(1)
  expect(closeDb).not.toHaveBeenCalled()
})

it('closes the database when opening the listener throws synchronously', async () => {
  delete process.env.OLD_ACCOUNTS_URL
  const bindError = Object.assign(new Error('invalid port'), { code: 'ERR_SOCKET_BAD_PORT' })
  jest.mocked(Koa.prototype.listen).mockImplementation(() => {
    throw bindError
  })

  await expect(Promise.resolve().then(async () => await serveAccount(ctx, {}))).rejects.toBe(bindError)
  expect(closeDb).toHaveBeenCalledTimes(1)
})
