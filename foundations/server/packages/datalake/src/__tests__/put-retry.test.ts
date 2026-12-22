// SPDX-License-Identifier: EPL-2.0

import { MeasureMetricsContext, type WorkspaceUuid } from '@hcengineering/core'
import { Readable } from 'stream'
import { DatalakeService } from '../index'

jest.mock('@hcengineering/server-token', () => ({
  generateToken: (): string => 'test-token'
}))

const ctx = new MeasureMetricsContext('test', {})
const workspace = { uuid: 'workspace' as WorkspaceUuid, url: 'workspace' }

function mockUpload (bodies: string[]): jest.SpiedFunction<typeof fetch> {
  return jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    const file = init?.body instanceof FormData ? init.body.get('file') : null
    if (!(file instanceof File)) throw new Error('Expected an uploaded file')

    bodies.push(await file.text())
    if (bodies.length === 1) return new Response('Upload unavailable', { status: 503 })

    return Response.json([{ key: 'blob', metadata: { etag: 'etag' } }])
  })
}

describe('Datalake upload retries', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('does not send a stream when the attempt limit is zero', async () => {
    const service = new DatalakeService(
      { kind: 'datalake', name: 'lake', endpoint: 'http://localhost' },
      { retryCount: 0, retryInterval: 0 }
    )
    const request = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json([{ key: 'blob', metadata: { etag: 'etag' } }]))

    const stream = Readable.from([Buffer.from('data')])
    const [result] = await Promise.allSettled([service.put(ctx, workspace, 'blob', stream, 'text/plain', 4)])

    expect(request).not.toHaveBeenCalled()
    expect(result.status).toBe('rejected')
  })

  it('propagates a failed stream upload without sending an empty body', async () => {
    const service = new DatalakeService(
      { kind: 'datalake', name: 'lake', endpoint: 'http://localhost' },
      { retryCount: 2, retryInterval: 0 }
    )
    const bodies: string[] = []
    const request = mockUpload(bodies)

    const stream = Readable.from([Buffer.from('data')])
    const [result] = await Promise.allSettled([service.put(ctx, workspace, 'blob', stream, 'text/plain', 4)])

    expect(bodies).toEqual(['data'])
    expect(request).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ status: 'rejected', reason: { message: 'Upload unavailable' } })
  })

  it.each([Buffer.from('data'), 'data'])('retries a reusable body (%p) with the same bytes', async (body) => {
    const service = new DatalakeService(
      { kind: 'datalake', name: 'lake', endpoint: 'http://localhost' },
      { retryCount: 2, retryInterval: 0 }
    )
    const bodies: string[] = []
    const request = mockUpload(bodies)

    await expect(service.put(ctx, workspace, 'blob', body, 'text/plain', 4)).resolves.toEqual({
      etag: 'etag',
      versionId: ''
    })
    expect(bodies).toEqual(['data', 'data'])
    expect(request).toHaveBeenCalledTimes(2)
  })
})
