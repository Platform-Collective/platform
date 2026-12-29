// SPDX-License-Identifier: EPL-2.0
import { type AddressInfo, createServer, type Socket } from 'node:net'
import { type Request, type Response } from 'express'
import { MeasureMetricsContext } from '@hcengineering/core'
import config, { getTlsSettings } from '../config'
import { MailClient } from '../mail'
import { handleSendMail } from '../main'

jest.mock('../config', () => ({
  source: 'source@example.test',
  smtpConfig: {},
  getTlsSettings: jest.fn()
}))

interface Scenario {
  reject?: 451 | 550
  partial?: boolean
  disconnect?: boolean
  finalReply?: 451 | 550
  dataCommandReject?: 451 | 550
  hang?: 'greeting' | 'data'
  tls?: boolean
  attachment?: boolean
}

async function send (scenario: Scenario): Promise<{ status: number, body: unknown, data: number, attachment: boolean }> {
  let data = 0
  let attachment = false
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
    if (scenario.hang === 'greeting') return
    socket.write('220 test ready\r\n')
    let input = ''
    let inData = false
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      input += chunk
      let end = input.indexOf('\r\n')
      while (end !== -1) {
        const line = input.slice(0, end)
        input = input.slice(end + 2)
        if (inData) {
          if (line.includes('filename=note.txt') || line.includes('filename="note.txt"')) attachment = true
          if (line === '.') {
            inData = false
            data++
            if (scenario.hang === 'data') return
            if (scenario.disconnect === true) {
              socket.destroy()
              return
            }
            socket.write(
              scenario.finalReply !== undefined ? `${scenario.finalReply} message rejected\r\n` : '250 OK\r\n'
            )
          }
        } else if (line === 'DATA') {
          if (scenario.dataCommandReject !== undefined) {
            socket.write(`${scenario.dataCommandReject} DATA rejected\r\n`)
          } else {
            inData = true
            socket.write('354 End with a dot\r\n')
          }
        } else if (line === 'QUIT') {
          socket.end('221 bye\r\n')
        } else if (
          line.startsWith('RCPT TO:') &&
          scenario.reject !== undefined &&
          (scenario.partial !== true || line.includes('blocked@'))
        ) {
          socket.write(`${scenario.reject} rejected address@example.test\r\n`)
        } else {
          socket.write('250 OK\r\n')
        }
        end = input.indexOf('\r\n')
      }
    })
  })
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })
  Object.assign(config.smtpConfig ?? {}, { Host: '127.0.0.1', Port: (server.address() as AddressInfo).port })
  jest.mocked(getTlsSettings).mockReturnValue({ secure: scenario.tls === true, ignoreTLS: false })
  const originalKey = process.env.API_KEY
  process.env.API_KEY = 'test-key'
  const realTimeout = global.setTimeout
  const timer = jest
    .spyOn(global, 'setTimeout')
    .mockImplementation((fn, ms, ...args) => realTimeout(fn, ms === 20_000 ? 350 : ms, ...args))
  const client = new MailClient()
  try {
    let status = 200
    let body: unknown
    const req = {
      headers: {},
      body: {
        apiKey: 'test-key',
        subject: 'Test',
        text: 'Body',
        to: scenario.partial === true ? ['recipient@example.test', 'blocked@example.test'] : ['recipient@example.test'],
        ...(scenario.attachment === true
          ? { attachments: [{ filename: 'note.txt', content: 'hello', contentType: 'text/plain' }] }
          : {})
      }
    } as unknown as Request
    const res = {
      status (code: number) {
        status = code
        return this
      },
      send (value: unknown) {
        body = value
        return this
      }
    } as unknown as Response
    await handleSendMail(client, req, res, new MeasureMetricsContext('smtp-test', {}))
    if (scenario.hang !== undefined && sockets.size > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 50))
    }
    if (scenario.hang !== undefined) expect(sockets.size).toBe(0)
    return { status, body, data, attachment }
  } finally {
    if (originalKey === undefined) delete process.env.API_KEY
    else process.env.API_KEY = originalKey
    timer.mockRestore()
    client.close()
    for (const socket of sockets) socket.destroy()
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve()
      })
    })
  }
}

it.each<[Scenario, number, number, string]>([
  [{ reject: 451 }, 503, 0, 'smtp_transient_rejection'],
  [{ reject: 550 }, 502, 0, 'smtp_permanent_rejection'],
  [{ finalReply: 451 }, 503, 1, 'smtp_transient_rejection'],
  [{ dataCommandReject: 451 }, 503, 0, 'smtp_transient_rejection'],
  [{ dataCommandReject: 550 }, 502, 0, 'smtp_permanent_rejection'],
  [{ reject: 451, partial: true, finalReply: 550 }, 502, 1, 'smtp_permanent_rejection'],
  [{ tls: true }, 502, 0, 'smtp_tls_failed'],
  [{ hang: 'greeting' }, 503, 0, 'provider_timeout']
])('reports definite non-acceptance for %j', async (scenario, status, data, reason) => {
  expect(await send(scenario)).toMatchObject({ status, data, body: { status: 'not_accepted', reason } })
})

it.each<Scenario>([{ disconnect: true }, { hang: 'data' }])(
  'keeps acceptance unknown after DATA without resending (%j)',
  async (scenario) => {
    expect(await send(scenario)).toMatchObject({ status: 202, data: 1, body: { status: 'unknown' } })
  }
)

it('reports partial acceptance', async () => {
  expect(await send({ reject: 451, partial: true })).toMatchObject({
    status: 202,
    data: 1,
    body: { status: 'partial', reason: 'smtp_partial_acceptance' }
  })
})

it('sends an ordinary text attachment', async () => {
  expect(await send({ attachment: true })).toMatchObject({ status: 200, data: 1, attachment: true })
})
