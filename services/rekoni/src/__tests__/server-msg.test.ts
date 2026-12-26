// SPDX-License-Identifier: EPL-2.0

import { systemAccountUuid, type WorkspaceUuid } from '@hcengineering/core'
import { generateToken } from '@hcengineering/server-token'
import { type ChildProcess, spawn } from 'child_process'
import { createServer } from 'net'
import { join } from 'path'
import { bodylessOutlookFixture, outlookFixture, plainOutlookFixture } from './outlook-fixture'

const SECRET = 'rekoni-http-test-secret-for-local-extraction-only'
const MSG_TYPE = 'application/vnd.ms-outlook'

interface TextResponse {
  matched: boolean
  content: string
  error?: unknown
  code?: string
}

describe('MSG HTTP extraction', () => {
  let service: ChildProcess
  let baseUrl: string
  let token: string

  beforeAll(async () => {
    const port = await availablePort()
    baseUrl = `http://127.0.0.1:${port}`
    service = spawn(process.execPath, ['-r', 'ts-node/register', 'src/index.ts'], {
      cwd: join(__dirname, '../..'),
      env: {
        ...process.env,
        ENABLE_CONSOLE: 'false',
        PORT: `${port}`,
        SECRET,
        SERVICE_ID: 'rekoni-test',
        TS_NODE_TRANSPILE_ONLY: 'true'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    token = generateToken(
      systemAccountUuid,
      '123e4567-e89b-42d3-a456-426614174000' as WorkspaceUuid,
      { service: 'rekoni' },
      SECRET
    )
    await waitForService(service, baseUrl)
  }, 30000)

  afterAll(async () => {
    if (service.exitCode !== null || service.signalCode !== null) return
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => {
        service.kill('SIGKILL')
        resolve()
      }, 5000)
      service.once('exit', () => {
        clearTimeout(timeout)
        resolve()
      })
      service.kill('SIGTERM')
    })
  })

  it('dispatches a PDF-named Outlook message to the MSG reader over HTTP', async () => {
    const data = plainOutlookFixture()

    const response = await post(baseUrl, token, 'report.pdf', MSG_TYPE, data)

    expect(response.status).toBe(200)
    expect(response.body.matched).toBe(true)
    expect(response.body.error).toBeUndefined()
    expect(response.body.content).toContain('Subj')
    expect(response.body.content).toContain('Body')
  })

  it.each([
    ['missing-table.msg', outlookFixture({ rootTable: 'missing' })],
    ['non-mail.msg', outlookFixture({ fields: { '001a001f': 'IPM.Contact', '1000001f': 'Body Orchard' } })]
  ])('returns HTTP 400 for invalid Outlook input %s', async (name, data) => {
    const response = await post(baseUrl, token, name, MSG_TYPE, data)

    expect(response.status).toBe(400)
    expect(response.body.matched).toBe(true)
    expect(response.body.content).toBe('')
    expect(response.body.error).toBeDefined()
    expect(response.body.code).toBe('INVALID_DOCUMENT')
  })

  it('returns the subject of a valid message without a plain or HTML body', async () => {
    const response = await post(baseUrl, token, 'message-without-body.msg', MSG_TYPE, bodylessOutlookFixture())

    expect(response.status).toBe(200)
    expect(response.body.matched).toBe(true)
    expect(response.body.content).toContain('Simple Juniper')
    expect(response.body.error).toBeUndefined()
  })

  it('returns HTTP 400 for malformed compound input', async () => {
    const response = await post(baseUrl, token, 'broken.msg', MSG_TYPE, Buffer.from('not an MSG file'))

    expect(response.status).toBe(400)
    expect(response.body.matched).toBe(true)
    expect(response.body.content).toBe('')
    expect(response.body.error).toBeDefined()
  })
})

async function availablePort (): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('No test port available')
  const { port } = address
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error !== undefined) {
        reject(error)
      } else {
        resolve()
      }
    })
  })
  return port
}

async function waitForService (service: ChildProcess, baseUrl: string): Promise<void> {
  const deadline = Date.now() + 20000
  while (Date.now() < deadline) {
    if (service.exitCode !== null) throw new Error(`Rekoni test service exited with ${service.exitCode}`)
    try {
      await fetch(baseUrl)
      return
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
  throw new Error('Rekoni test service did not start')
}

async function post (
  baseUrl: string,
  token: string,
  name: string,
  type: string,
  data: Buffer
): Promise<{ status: number, body: TextResponse }> {
  const response = await fetch(`${baseUrl}/toText?name=${encodeURIComponent(name)}&type=${encodeURIComponent(type)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
    body: new Uint8Array(data)
  })
  return { status: response.status, body: (await response.json()) as TextResponse }
}
