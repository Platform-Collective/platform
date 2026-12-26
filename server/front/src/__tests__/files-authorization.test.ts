// SPDX-License-Identifier: EPL-2.0

import { getClient } from '@hcengineering/account-client'
import {
  AccountRole,
  MeasureMetricsContext,
  systemAccountUuid,
  type AccountUuid,
  type WorkspaceUuid
} from '@hcengineering/core'
import { DummyStorageAdapter } from '@hcengineering/storage'
import express, { type Express } from 'express'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { Server } from 'node:http'
import { type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { finished } from 'node:stream/promises'
import { start } from '..'

jest.mock('@hcengineering/account-client', () => ({ getClient: jest.fn() }))

const workspace = 'test-workspace' as WorkspaceUuid
const account = 'test-account' as AccountUuid

describe('Front file authorization', () => {
  const storage = new DummyStorageAdapter()
  const put = jest.spyOn(storage, 'put').mockImplementation(async (_ctx, _workspace, _key, data) => {
    if (typeof data !== 'string' && !Buffer.isBuffer(data)) {
      await finished(data.resume())
    }
    return { etag: 'etag', versionId: null }
  })
  const remove = jest.spyOn(storage, 'remove')
  const accountsUrl = 'http://accounts.test'
  const actualAccounts = jest.requireActual<typeof import('@hcengineering/account-client')>(
    '@hcengineering/account-client'
  )
  const client = actualAccounts.getClient(accountsUrl)
  const login = jest.spyOn(client, 'getLoginInfoByToken')
  let server: Server
  let baseUrl: string
  let tempDir: string

  beforeAll(async () => {
    jest.mocked(getClient).mockReturnValue(client)
    jest.spyOn(client, 'getWorkspaceInfo').mockResolvedValue({
      uuid: workspace,
      url: 'test',
      name: 'Test',
      createdOn: 0,
      versionMajor: 0,
      versionMinor: 0,
      versionPatch: 0,
      mode: 'active',
      processingAttemps: 0
    })
    const listen = jest.spyOn(express.application, 'listen').mockImplementation(function (this: Express) {
      server = new Server(this).listen(0, '127.0.0.1')
      return server
    })
    tempDir = mkdtempSync(join(tmpdir(), 'front-test-'))
    const env = jest.replaceProperty(process, 'env', { ...process.env, TMPDIR: tempDir })
    jest.useFakeTimers()
    try {
      start(
        new MeasureMetricsContext('front-test', {}),
        {
          storageAdapter: storage,
          accountsUrl,
          uploadUrl: '',
          filesUrl: '',
          modelVersion: '',
          version: '',
          rekoniUrl: '',
          telegramUrl: '',
          gmailUrl: '',
          calendarUrl: '',
          collaboratorUrl: ''
        },
        0
      )
    } finally {
      jest.useRealTimers()
      env.restore()
      listen.mockRestore()
    }
    if (!server.listening) await once(server, 'listening')
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  beforeEach(() => {
    put.mockClear()
    remove.mockClear()
    login.mockReset()
  })

  afterAll(async () => {
    try {
      if (server !== undefined) {
        const closed = once(server, 'close')
        server.close()
        await closed
      }
    } finally {
      if (tempDir !== undefined) rmSync(tempDir, { recursive: true, force: true })
      jest.restoreAllMocks()
    }
  })

  function setRole (role: AccountRole, actor = account, target = workspace): void {
    login.mockResolvedValue({
      account: actor,
      workspace: target,
      workspaceUrl: 'test',
      token: 'test-token',
      endpoint: '',
      role
    })
  }

  async function writeFile (method: 'POST' | 'DELETE', key: string, scoped: boolean): Promise<number> {
    const url = new URL(scoped ? `/files/${workspace}/file` : '/files', baseUrl)
    const headers = { Authorization: 'Bearer test-token' }
    let body: FormData | undefined
    if (method === 'POST') {
      body = new FormData()
      body.append('file', new Blob(['content']), key)
    } else {
      url.searchParams.set('file', key)
    }
    const response = await fetch(url, { method, headers, body })
    await response.arrayBuffer()
    return response.status
  }

  describe.each([false, true])('workspace in route: %s', (scoped) => {
    describe.each(['POST', 'DELETE'] as const)('%s on the reserved key', (method) => {
      test.each([
        AccountRole.ReadOnlyGuest,
        AccountRole.DocGuest,
        AccountRole.Guest,
        AccountRole.User,
        AccountRole.Maintainer
      ])('rejects %s', async (role) => {
        setRole(role)
        expect(await writeFile(method, 'logo', scoped)).toBe(403)
        expect(put).not.toHaveBeenCalled()
        expect(remove).not.toHaveBeenCalled()
      })
    })

    test.each([
      [AccountRole.Owner, account],
      [AccountRole.Admin, account],
      [AccountRole.Admin, systemAccountUuid]
    ])('allows logo writes by %s with account %s', async (role, actor) => {
      setRole(role, actor)
      expect(await writeFile('POST', 'logo', scoped)).toBe(200)
      expect(put).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ uuid: workspace }),
        'logo',
        expect.anything(),
        expect.any(String),
        expect.any(Number)
      )
      expect(await writeFile('DELETE', 'logo', scoped)).toBe(200)
      expect(remove).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ uuid: workspace }), ['logo'])
    })
  })

  test.each([
    [AccountRole.Owner, 'POST'],
    [AccountRole.Owner, 'DELETE'],
    [AccountRole.Admin, 'POST'],
    [AccountRole.Admin, 'DELETE']
  ] as const)('rejects %s from another workspace attempting %s', async (role, method) => {
    setRole(role, account, 'other-workspace' as WorkspaceUuid)
    expect(await writeFile(method, 'logo', false)).toBe(403)
    expect(put).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
  })

  test('keeps regular file uploads and deletions available to writable guests', async () => {
    setRole(AccountRole.Guest)
    expect(await writeFile('POST', 'attachment', false)).toBe(200)
    expect(login).not.toHaveBeenCalled()
    expect(await writeFile('DELETE', 'attachment', false)).toBe(200)
    expect(remove).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ uuid: workspace }), ['attachment'])
  })

  test.each([AccountRole.ReadOnlyGuest, AccountRole.DocGuest])('rejects regular file deletion by %s', async (role) => {
    setRole(role)
    expect(await writeFile('DELETE', 'attachment', false)).toBe(403)
    expect(remove).not.toHaveBeenCalled()
  })
})
