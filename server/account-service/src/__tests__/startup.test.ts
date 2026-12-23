// SPDX-License-Identifier: EPL-2.0

import { type AccountDB, getAccountDB } from '@hcengineering/account'
import { registerProviders } from '@hcengineering/auth-providers'
import { AccountRole, type AccountUuid, MeasureMetricsContext, type WorkspaceUuid } from '@hcengineering/core'
import { decodeToken, generateToken } from '@hcengineering/server-token'
import { Server } from 'http'
import Koa from 'koa'
import { type AddressInfo } from 'net'

import { serveAccount } from '../index'
import { migrateFromOldAccounts } from '../migration/migration'

jest.mock('@hcengineering/account', () => ({
  __esModule: true,
  ...jest.requireActual('@hcengineering/account'),
  getAccountDB: jest.fn()
}))
jest.mock('@hcengineering/auth-providers', () => ({ registerProviders: jest.fn() }))
jest.mock('../migration/migration', () => ({ migrateFromOldAccounts: jest.fn() }))

const db = Object.create(null) as AccountDB
const closeDb = jest.fn()
const failure = new Error('migration failed')
const ctx = new MeasureMetricsContext('account-startup', {})
let listen: jest.SpiedFunction<Koa['listen']>
let on: jest.SpiedFunction<typeof process.on>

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
  listen = jest.spyOn(Koa.prototype, 'listen').mockReturnValue(new Server())
  on = jest.spyOn(process, 'on').mockReturnValue(process)
  jest.spyOn(console, 'log').mockImplementation(() => {})
  jest.useFakeTimers()
})

afterEach(() => {
  jest.restoreAllMocks()
  jest.clearAllMocks()
  jest.useRealTimers()
})

it.each([undefined, '', '   '])('rejects startup with an invalid server secret (%s)', async (secret) => {
  if (secret === undefined) delete process.env.SERVER_SECRET
  else process.env.SERVER_SECRET = secret

  await expect(serveAccount(ctx, {})).rejects.toThrow('SERVER_SECRET must be set to a non-empty value')
  expect(getAccountDB).not.toHaveBeenCalled()
  expect(listen).not.toHaveBeenCalled()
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

    expect(listen).not.toHaveBeenCalled()
    expect(registerProviders).not.toHaveBeenCalled()
    failMigration(failure)
    await expect(starting).rejects.toBe(failure)
    expect(migrateFromOldAccounts).toHaveBeenCalledWith(process.env.OLD_ACCOUNTS_URL, db, process.env.OLD_ACCOUNTS_NS)
    expect(listen).not.toHaveBeenCalled()
    expect(registerProviders).not.toHaveBeenCalled()
    expect(closeDb).toHaveBeenCalledTimes(1)
  }
)

it('rejects startup and closes the database when the server cannot bind', async () => {
  delete process.env.OLD_ACCOUNTS_URL
  const server = new Server()
  const bindError = Object.assign(new Error('address already in use'), { code: 'EADDRINUSE' })
  listen.mockImplementation(() => {
    void Promise.resolve().then(() => {
      if (server.listenerCount('error') > 0) server.emit('error', bindError)
    })
    return server
  })

  await expect(async () => {
    await serveAccount(ctx, {})
  }).rejects.toBe(bindError)
  expect(closeDb).toHaveBeenCalledTimes(1)
})

it('registers providers and begins listening after a successful migration', async () => {
  const server = new Server()
  jest.mocked(migrateFromOldAccounts).mockResolvedValue(undefined)
  listen.mockImplementation(() => {
    expect(migrateFromOldAccounts).toHaveBeenCalledTimes(1)
    void Promise.resolve().then(() => server.emit('listening'))
    return server
  })
  const starting = serveAccount(ctx, {})

  expect(listen).not.toHaveBeenCalled()
  expect(registerProviders).not.toHaveBeenCalled()
  await expect(starting).resolves.toBeUndefined()
  expect(listen).toHaveBeenCalledTimes(1)
  expect(registerProviders).toHaveBeenCalledTimes(1)
  expect(closeDb).not.toHaveBeenCalled()
})

it('closes the database when opening the listener throws synchronously', async () => {
  delete process.env.OLD_ACCOUNTS_URL
  const bindError = Object.assign(new Error('invalid port'), { code: 'ERR_SOCKET_BAD_PORT' })
  listen.mockImplementation(() => {
    throw bindError
  })

  await expect(async () => {
    await serveAccount(ctx, {})
  }).rejects.toBe(bindError)
  expect(closeDb).toHaveBeenCalledTimes(1)
})

it('preserves session provenance and authority restrictions when issuing cookies', async () => {
  jest.useRealTimers()
  delete process.env.OLD_ACCOUNTS_URL

  const accountUuid = '00000000-0000-4000-8000-000000000001' as AccountUuid
  const workspace = '00000000-0000-4000-8000-000000000002' as WorkspaceUuid
  let server = new Server()
  listen.mockImplementation(function (this: Koa) {
    const handleRequest = this.callback()
    server = new Server((req, res) => {
      void handleRequest(req, res)
    })
    return server.listen(0, '127.0.0.1')
  })
  await serveAccount(ctx, {})

  async function issueCookie (token: string, viaCookie = false): Promise<ReturnType<typeof decodeToken>> {
    const { port } = server.address() as AddressInfo
    const response = await fetch(`http://127.0.0.1:${port}/cookie`, {
      method: 'PUT',
      headers: viaCookie ? { Cookie: `account-metadata-Token=${token}` } : { Authorization: `Bearer ${token}` }
    })
    expect(response.status).toBe(204)
    const cookie = response.headers.getSetCookie()[0]
    return decodeToken(cookie.split(';')[0].slice('account-metadata-Token='.length))
  }

  try {
    const now = Math.floor(Date.now() / 1000)
    const nbf = now - 60
    const exp = now + 60
    const session = await issueCookie(
      generateToken(accountUuid, workspace, { authMethod: 'password', accountSession: 'true' }, undefined, {
        nbf,
        exp
      })
    )
    expect(session.workspace).toBeUndefined()
    expect(session.extra?.accountSession).toBe('true')
    expect(session).toMatchObject({ account: accountUuid, nbf, exp })

    const grant = { workspace, role: AccountRole.User }
    const limited = await issueCookie(generateToken(accountUuid, undefined, undefined, undefined, { grant, exp, nbf }))
    expect(limited).toMatchObject({ account: accountUuid, grant, nbf, exp })
    expect(limited.extra?.accountSession).toBeUndefined()

    const legacy = await issueCookie(generateToken(accountUuid), true)
    expect(legacy.extra?.accountSession).toBeUndefined()
  } finally {
    const close = on.mock.calls.find(([event]) => event === 'SIGTERM')?.[1]
    close?.('SIGTERM')
    server.closeAllConnections()
  }
})
