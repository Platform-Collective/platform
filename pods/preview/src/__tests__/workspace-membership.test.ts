// SPDX-License-Identifier: EPL-2.0

import {
  AccountRole,
  type AccountUuid,
  MeasureMetricsContext,
  type WorkspaceInfoWithStatus,
  type WorkspaceUuid
} from '@hcengineering/core'
import { setMetadata } from '@hcengineering/platform'
import { getAccountClient } from '@hcengineering/server-client'
import serverToken, { generateToken } from '@hcengineering/server-token'
import { createHash } from 'crypto'
import express from 'express'
import { readFileSync } from 'fs'
import { mkdtemp, rename, rm, writeFile } from 'fs/promises'
import { type Server } from 'http'
import { type AddressInfo } from 'net'
import { tmpdir } from 'os'
import { join } from 'path'

import { createServer } from '../server'

type LoginInfo = Awaited<ReturnType<ReturnType<typeof getAccountClient>['getLoginWithWorkspaceInfo']>>
const getLoginWithWorkspaceInfo = jest.fn<Promise<LoginInfo>, []>()
const getUserWorkspaces = jest.fn<Promise<WorkspaceInfoWithStatus[]>, []>()
jest.mock('@hcengineering/server-client', () => ({
  ...jest.requireActual('@hcengineering/server-client'),
  getAccountClient: jest.fn(() => ({ getUserWorkspaces, getLoginWithWorkspaceInfo }))
}))

jest.mock('@hcengineering/server-storage', () => ({
  storageConfigFromEnv: jest.fn(),
  buildStorageFromConfig: jest.fn()
}))
const thumbnailFixture = { filePath: __filename, mimeType: 'image/png' }
const thumbnailETag = expectedETag(readFileSync(__filename))

function expectedETag (bytes: Buffer | string): string {
  return `"${createHash('sha256').update('image/png\0').update(bytes).digest('hex')}"`
}

jest.mock('../service', () => ({
  createPreviewService: () => ({
    thumbnail: () => Promise.resolve(thumbnailFixture),
    metadata: () => Promise.resolve({ width: 128, height: 128 })
  })
}))

const workspaceA = '00000000-0000-4000-8000-00000000000a' as WorkspaceUuid
const workspaceB = '00000000-0000-4000-8000-00000000000b' as WorkspaceUuid
function accountUuid (id: string): AccountUuid {
  return `00000000-0000-4000-8000-0000000000${id}` as AccountUuid
}
const memberWorkspace: WorkspaceInfoWithStatus = {
  uuid: workspaceA,
  name: 'Workspace A',
  url: 'workspace-a',
  createdOn: 0,
  versionMajor: 0,
  versionMinor: 7,
  versionPatch: 0,
  mode: 'active',
  processingAttemps: 0
}

interface PreviewServer {
  baseUrl: string
  close: () => Promise<void>
}

let previewServer: PreviewServer
const ctx = new MeasureMetricsContext('preview-test', {})
let onRequest: (() => void) | undefined

async function startPreview (accountsUrl?: string): Promise<PreviewServer> {
  const preview = await createServer(ctx, {
    Port: 0,
    Secret: 'preview-test-secret',
    ServiceID: 'preview-test',
    AccountsUrl: accountsUrl,
    Cache: { enabled: false, cachePath: undefined, cacheSize: undefined, gcInterval: undefined },
    LibreOffice: {
      concurrency: 1,
      timeout: 60 * 1000,
      firstPageOnly: true,
      embeddedThumbnails: true,
      embeddedConcurrency: 4,
      maxFileSize: 50 * 1024 * 1024
    }
  })
  const app = express()
  app.use((_req, _res, next) => {
    next()
    onRequest?.()
  })
  app.use(preview.app)
  const server = await new Promise<Server>((resolve) => {
    const listener = app.listen(0, '127.0.0.1', () => {
      resolve(listener)
    })
  })
  return {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: async () => {
      preview.close()
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err != null) {
            reject(err)
          } else {
            resolve()
          }
        })
      })
    }
  }
}

beforeAll(async () => {
  setMetadata(serverToken.metadata.Secret, 'preview-test-secret')
  previewServer = await startPreview('http://account.example')
})

afterAll(async () => {
  await previewServer.close()
})

beforeEach(() => {
  onRequest = undefined
  jest.clearAllMocks()
  getUserWorkspaces.mockReset().mockResolvedValue([memberWorkspace])
  getLoginWithWorkspaceInfo.mockReset().mockResolvedValue(loginInfo('01'))
})

async function thumbnail (
  token: string,
  workspace: WorkspaceUuid,
  baseUrl: string = previewServer.baseUrl,
  headers?: Record<string, string>
): Promise<Response> {
  const response = await fetch(`${baseUrl}/image/width=128/${workspace}/blob`, {
    headers: { Cookie: `account-metadata-Token=${token}`, ...headers }
  })
  await response.text()
  return response
}

function memberToken (id: string, extra?: Record<string, string>): string {
  return generateToken(accountUuid(id), undefined, {
    accountSession: 'true',
    ...extra
  })
}

it('allows a regular member with a workspace-less cookie', async () => {
  const token = memberToken('01', { authMethod: 'password' })
  const response = await thumbnail(token, workspaceA)
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('private, no-cache')
  expect(getAccountClient).toHaveBeenCalledWith(token)

  const metadata = await fetch(`${previewServer.baseUrl}/metadata/${workspaceA}/blob`, {
    headers: { Authorization: `Bearer ${token}` }
  })
  expect(await metadata.json()).toMatchObject({ width: 128, height: 128 })
  expect(metadata.status).toBe(200)
  expect(metadata.headers.get('Cache-Control')).toBe('private, no-store')
  expect(getUserWorkspaces).toHaveBeenCalledTimes(1)
})

it('rejects a workspace-less cookie for a workspace outside the membership list', async () => {
  getLoginWithWorkspaceInfo.mockResolvedValue(loginInfo('02', AccountRole.User))
  expect((await thumbnail(memberToken('02'), workspaceB)).status).toBe(401)
  expect(getUserWorkspaces).toHaveBeenCalledTimes(1)
})

it('warns once when the account URL is missing and keeps workspace-scoped previews available', async () => {
  const warn = jest.spyOn(ctx, 'warn')
  const unconfigured = await startPreview(' ')
  try {
    expect((await thumbnail(memberToken('01'), workspaceA, unconfigured.baseUrl)).status).toBe(401)
    const metadata = await fetch(`${unconfigured.baseUrl}/metadata/${workspaceA}/blob`, {
      headers: { Authorization: `Bearer ${memberToken('01')}` }
    })
    expect(await metadata.json()).toEqual({ message: 'Unauthorized' })
    expect(metadata.status).toBe(401)
    const scopedToken = generateToken(accountUuid('01'), workspaceA)
    expect((await thumbnail(scopedToken, workspaceA, unconfigured.baseUrl)).status).toBe(200)
    expect(getAccountClient).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('ACCOUNTS_URL'))
  } finally {
    warn.mockRestore()
    await unconfigured.close()
  }
})

it('logs the account service failure code without exposing its details', async () => {
  const log = jest.spyOn(ctx, 'error')
  const cause = Object.assign(new Error('sensitive connection details'), { code: 'ECONNREFUSED' })
  getUserWorkspaces.mockRejectedValueOnce(new TypeError('fetch failed', { cause }))
  try {
    const response = await fetch(`${previewServer.baseUrl}/metadata/${workspaceA}/blob`, {
      headers: { Authorization: `Bearer ${memberToken('12')}` }
    })

    expect(await response.json()).toEqual({ message: 'Workspace membership could not be verified' })
    expect(response.status).toBe(503)
    expect(log).toHaveBeenCalledWith('Workspace membership could not be verified', {
      code: 503,
      message: 'Workspace membership could not be verified',
      cause: 'ECONNREFUSED'
    })
  } finally {
    log.mockRestore()
  }
})

it('fails closed on account service errors and checks again on the next request', async () => {
  getUserWorkspaces.mockRejectedValueOnce(new Error('Account service unavailable'))
  getLoginWithWorkspaceInfo.mockResolvedValue(loginInfo('04'))
  const token = memberToken('04')
  expect((await thumbnail(token, workspaceA)).status).toBe(503)
  expect((await thumbnail(token, workspaceA)).status).toBe(200)
  expect(getUserWorkspaces).toHaveBeenCalledTimes(2)
})

it('shares membership checks for concurrent thumbnails and keeps accounts separate', async () => {
  getLoginWithWorkspaceInfo.mockResolvedValue(loginInfo('05'))
  const token = memberToken('05')
  let resolveLookup: (workspaces: WorkspaceInfoWithStatus[]) => void = () => {}
  getUserWorkspaces.mockReturnValueOnce(
    new Promise((resolve) => {
      resolveLookup = resolve
    })
  )
  const arrived = new Promise<void>((resolve) => {
    let count = 0
    onRequest = () => {
      if (++count === 2) resolve()
    }
  })
  const results = Promise.all([thumbnail(token, workspaceA), thumbnail(token, workspaceA)])
  await arrived
  const callsWhilePending = getUserWorkspaces.mock.calls.length
  resolveLookup([memberWorkspace])
  expect((await results).map((result) => result.status)).toEqual([200, 200])
  expect(callsWhilePending).toBe(1)
  expect((await thumbnail(token, workspaceB)).status).toBe(401)
  const oldCookie = generateToken('00000000-0000-4000-8000-000000000005' as AccountUuid)
  expect((await thumbnail(oldCookie, workspaceA)).status).toBe(401)
  const actionToken = memberToken('05', { restoreEmail: 'member@example.com' })
  expect((await thumbnail(actionToken, workspaceA)).status).toBe(401)
  expect(getUserWorkspaces).toHaveBeenCalledTimes(1)

  getUserWorkspaces.mockResolvedValueOnce([])
  getLoginWithWorkspaceInfo.mockResolvedValueOnce(loginInfo('06'))
  expect((await thumbnail(memberToken('06'), workspaceA)).status).toBe(401)
  expect(getUserWorkspaces).toHaveBeenCalledTimes(2)
})

function loginInfo (id: string, roleInB: AccountRole | null = null): LoginInfo {
  const workspaceInfo: LoginInfo['workspaces'][WorkspaceUuid] = {
    url: 'workspace-a',
    mode: 'active',
    endpoint: { internalUrl: '', externalUrl: '', region: '' },
    version: { versionMajor: 0, versionMinor: 7, versionPatch: 0 },
    role: AccountRole.User
  }
  return {
    account: accountUuid(id),
    workspaces: {
      [workspaceA]: workspaceInfo,
      [workspaceB]: { ...workspaceInfo, url: 'workspace-b', role: roleInB }
    },
    socialIds: []
  }
}

it('preserves the read-only guest restriction for preview routes', async () => {
  getUserWorkspaces.mockResolvedValue([memberWorkspace, { ...memberWorkspace, uuid: workspaceB, url: 'workspace-b' }])
  getLoginWithWorkspaceInfo.mockResolvedValue(loginInfo('07', AccountRole.ReadOnlyGuest))

  const token = memberToken('07')
  expect((await thumbnail(token, workspaceA)).status).toBe(200)
  expect((await thumbnail(token, workspaceB)).status).toBe(401)
  const metadata = await fetch(`${previewServer.baseUrl}/metadata/${workspaceB}/blob`, {
    headers: { Cookie: `account-metadata-Token=${token}` }
  })
  await metadata.text()
  expect(metadata.status).toBe(401)
  expect(getLoginWithWorkspaceInfo).toHaveBeenCalledTimes(1)
})

it('rejects membership without a role', async () => {
  getUserWorkspaces.mockResolvedValue([memberWorkspace, { ...memberWorkspace, uuid: workspaceB }])
  getLoginWithWorkspaceInfo.mockResolvedValue(loginInfo('08'))
  const token = memberToken('08')
  expect((await thumbnail(token, workspaceA)).status).toBe(200)
  expect((await thumbnail(token, workspaceB)).status).toBe(401)
})

it('fails closed on workspace role lookup errors and retries on the next request', async () => {
  getLoginWithWorkspaceInfo
    .mockResolvedValue(loginInfo('09'))
    .mockRejectedValueOnce(new Error('Account service unavailable'))
  const token = memberToken('09')
  expect((await thumbnail(token, workspaceA)).status).toBe(503)
  expect((await thumbnail(token, workspaceA)).status).toBe(200)
  expect(getLoginWithWorkspaceInfo).toHaveBeenCalledTimes(2)
})

it('refreshes preview permissions after the workspace cache expires', async () => {
  getLoginWithWorkspaceInfo.mockResolvedValue(loginInfo('10'))
  const token = memberToken('10')
  expect((await thumbnail(token, workspaceA)).status).toBe(200)

  const downgraded = loginInfo('10')
  downgraded.workspaces[workspaceA].role = AccountRole.ReadOnlyGuest
  getLoginWithWorkspaceInfo.mockResolvedValue(downgraded)
  expect((await thumbnail(token, workspaceA)).status).toBe(200)
  expect(getUserWorkspaces).toHaveBeenCalledTimes(1)

  const clock = jest.spyOn(performance, 'now').mockReturnValue(performance.now() + 31_000)
  try {
    expect((await thumbnail(token, workspaceA)).status).toBe(401)
    expect(getLoginWithWorkspaceInfo).toHaveBeenCalledTimes(2)
  } finally {
    clock.mockRestore()
  }
})

it('varies browser-cacheable thumbnails by the preview credential', async () => {
  const response = await thumbnail(generateToken(accountUuid('11'), workspaceA), workspaceA)

  expect(response.status).toBe(200)
  expect(response.headers.get('Vary')?.split(', ')).toEqual(
    expect.arrayContaining(['Accept', 'Cookie', 'Authorization'])
  )
})

it('revalidates a matching thumbnail only while the caller remains authorized', async () => {
  getLoginWithWorkspaceInfo.mockResolvedValue(loginInfo('13'))
  const token = memberToken('13')
  const conditional = { 'If-None-Match': thumbnailETag, 'Cache-Control': 'max-age=0' }
  const initial = await thumbnail(token, workspaceA)
  expect(initial.status).toBe(200)

  const revalidated = await thumbnail(token, workspaceA, undefined, conditional)
  expect(revalidated.status).toBe(304)
  expect(revalidated.headers.get('ETag')).toBe(thumbnailETag)
  expect(initial.headers.get('ETag')).toBe(thumbnailETag)
  expect(revalidated.headers.get('Cache-Control')).toBe('private, no-cache')
  expect(revalidated.headers.get('Vary')).toBe(initial.headers.get('Vary'))
  expect(revalidated.headers.get('Content-Type')).toBeNull()

  getUserWorkspaces.mockResolvedValue([])
  const clock = jest.spyOn(performance, 'now').mockReturnValue(performance.now() + 31_000)
  try {
    expect((await thumbnail(token, workspaceA, undefined, conditional)).status).toBe(401)
    expect(getUserWorkspaces).toHaveBeenCalledTimes(2)
  } finally {
    clock.mockRestore()
  }
})

it('uses the same revalidation policy for privileged thumbnails', async () => {
  const token = generateToken(accountUuid('14'), undefined, { admin: 'true' })
  const initial = await thumbnail(token, workspaceA)
  expect(initial.status).toBe(200)

  const revalidated = await thumbnail(token, workspaceA, undefined, {
    'If-None-Match': `"different", W/${thumbnailETag}`,
    'Cache-Control': 'max-age=0'
  })
  expect(revalidated.status).toBe(304)
  expect(revalidated.headers.get('ETag')).toBe(initial.headers.get('ETag'))
  expect(revalidated.headers.get('Cache-Control')).toBe('private, no-cache')
  expect(getAccountClient).not.toHaveBeenCalled()

  const changed = await thumbnail(token, workspaceA, undefined, {
    'If-None-Match': '"different"',
    'Cache-Control': 'max-age=0'
  })
  expect(changed.status).toBe(200)
})

it('uses the validator of the opened file when a thumbnail path is replaced', async () => {
  const root = await mkdtemp(join(tmpdir(), 'preview-validator-test-'))
  const filePath = join(root, 'thumbnail')
  const replacement = join(root, 'replacement')
  const token = generateToken(accountUuid('15'), workspaceA)
  thumbnailFixture.filePath = filePath
  try {
    await writeFile(filePath, 'first thumbnail')
    const conditional = { 'If-None-Match': expectedETag('first thumbnail'), 'Cache-Control': 'max-age=0' }
    expect((await thumbnail(token, workspaceA, undefined, conditional)).status).toBe(304)

    await writeFile(replacement, 'second thumbnail')
    await rename(replacement, filePath)
    const response = await fetch(`${previewServer.baseUrl}/image/width=128/${workspaceA}/blob`, {
      headers: { Cookie: `account-metadata-Token=${token}`, ...conditional }
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('ETag')).toBe(expectedETag('second thumbnail'))
    expect(await response.text()).toBe('second thumbnail')
  } finally {
    thumbnailFixture.filePath = __filename
    await rm(root, { force: true, recursive: true })
  }
})

it('returns a generic error when a thumbnail file cannot be opened', async () => {
  const root = await mkdtemp(join(tmpdir(), 'preview-validator-test-'))
  const token = generateToken(accountUuid('16'), workspaceA)
  thumbnailFixture.filePath = join(root, 'missing')
  try {
    const response = await fetch(`${previewServer.baseUrl}/image/width=128/${workspaceA}/blob`, {
      headers: { Cookie: `account-metadata-Token=${token}` }
    }).catch(() => undefined)
    expect(await response?.text()).toBe('Internal Server Error')
    expect(response?.status).toBe(500)
  } finally {
    thumbnailFixture.filePath = __filename
    await rm(root, { force: true, recursive: true })
  }
})
