// SPDX-License-Identifier: EPL-2.0

import { type AccountUuid, type WorkspaceInfoWithStatus, type WorkspaceUuid } from '@hcengineering/core'
import { setMetadata } from '@hcengineering/platform'
import { getAccountClient } from '@hcengineering/server-client'
import serverToken, { generateToken } from '@hcengineering/server-token'
import express, { type ErrorRequestHandler } from 'express'
import { type Server } from 'http'
import { type AddressInfo } from 'net'

import { withAuthorization, withBlob } from '../middleware'

const getUserWorkspaces = jest.fn<Promise<WorkspaceInfoWithStatus[]>, []>()
jest.mock('@hcengineering/server-client', () => ({
  ...jest.requireActual('@hcengineering/server-client'),
  getAccountClient: jest.fn(() => ({ getUserWorkspaces }))
}))

const workspaceA = '00000000-0000-4000-8000-00000000000a' as WorkspaceUuid
const workspaceB = '00000000-0000-4000-8000-00000000000b' as WorkspaceUuid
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

let server: Server
let baseUrl: string

beforeAll(async () => {
  setMetadata(serverToken.metadata.Secret, 'preview-test-secret')
  const app = express()
  app.get('/image/:transform/:workspace/:name', withAuthorization, withBlob, (_req, res) => {
    res.sendStatus(200)
  })
  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    res.sendStatus(err.code)
  }
  app.use(errorHandler)
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve)
  })
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err != null ? reject(err) : resolve()))
  })
})

beforeEach(() => {
  jest.clearAllMocks()
  getUserWorkspaces.mockReset().mockResolvedValue([memberWorkspace])
})

async function thumbnail (token: string, workspace: WorkspaceUuid): Promise<Response> {
  const response = await fetch(`${baseUrl}/image/width=128/${workspace}/blob`, {
    headers: { Cookie: `token=${token}` }
  })
  await response.text()
  return response
}

function memberToken (id: string, extra?: Record<string, string>): string {
  return generateToken(`00000000-0000-4000-8000-0000000000${id}` as AccountUuid, undefined, extra)
}

it('allows a regular member with a workspace-less cookie', async () => {
  const token = memberToken('01', { authMethod: 'password' })
  const response = await thumbnail(token, workspaceA)
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  expect(getAccountClient).toHaveBeenCalledWith(token)
})

it('rejects a workspace-less cookie for a workspace outside the membership list', async () => {
  expect((await thumbnail(memberToken('02'), workspaceB)).status).toBe(401)
  expect(getUserWorkspaces).toHaveBeenCalledTimes(1)
})

it('fails closed on account service errors and checks again on the next request', async () => {
  getUserWorkspaces.mockRejectedValueOnce(new Error('Account service unavailable'))
  const token = memberToken('04')
  expect((await thumbnail(token, workspaceA)).status).toBe(503)
  expect((await thumbnail(token, workspaceA)).status).toBe(200)
  expect(getUserWorkspaces).toHaveBeenCalledTimes(2)
})

it('shares membership checks for concurrent thumbnails and keeps accounts separate', async () => {
  const token = memberToken('05')
  const results = await Promise.all([thumbnail(token, workspaceA), thumbnail(token, workspaceA)])
  expect(results.map((result) => result.status)).toEqual([200, 200])
  expect((await thumbnail(token, workspaceB)).status).toBe(401)
  const actionToken = memberToken('05', { restoreEmail: 'member@example.com' })
  expect((await thumbnail(actionToken, workspaceA)).status).toBe(401)
  expect(getUserWorkspaces).toHaveBeenCalledTimes(1)

  getUserWorkspaces.mockResolvedValueOnce([])
  expect((await thumbnail(memberToken('06'), workspaceA)).status).toBe(401)
  expect(getUserWorkspaces).toHaveBeenCalledTimes(2)
})
