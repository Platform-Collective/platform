// SPDX-License-Identifier: EPL-2.0
import { Analytics } from '@hcengineering/analytics'
import { MeasureMetricsContext } from '@hcengineering/core'
import { decodeToken } from '@hcengineering/server-token'
import { format } from 'util'
import { serveStats } from '../stats'

const mockHandlers = new Map<string, (req: unknown) => void>()
jest.mock('koa', () => ({
  __esModule: true,
  default: jest.fn(() => {
    const app = { use: jest.fn(), listen: jest.fn(() => ({ close: jest.fn() })) }
    app.use.mockReturnValue(app)
    return app
  })
}))
jest.mock('koa-router', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    get: (route: string, handler: (req: unknown) => void) => mockHandlers.set('GET ' + route, handler),
    put: (route: string, handler: (req: unknown) => void) => mockHandlers.set('PUT ' + route, handler),
    routes: jest.fn(),
    allowedMethods: jest.fn()
  }))
}))
jest.mock('@hcengineering/server-token', () => ({
  __esModule: true,
  default: { metadata: {} },
  decodeToken: jest.fn(),
  requireTokenSecret: jest.fn(() => 'synthetic-server-secret')
}))

it.each(['GET /api/v1/overview', 'GET /api/v1/statistics', 'PUT /api/v1/statistics', 'PUT /api/v1/manage'])(
  'logs sanitized request diagnostics: %s',
  (route) => {
    const output: string[] = []
    jest.spyOn(console, 'error').mockImplementation((...args) => {
      output.push(format(...args))
    })
    const analytics = jest.spyOn(Analytics, 'handleError').mockImplementation(() => {})
    jest.spyOn(process, 'on').mockReturnValue(process)
    const previous = process.env.SERVER_SECRET
    process.env.SERVER_SECRET = 'synthetic-server-secret'
    const original = Object.assign(
      new Error('Request failed for https://user:password@example.com/path?token=test-private-diagnostic'),
      { code: 'ERR_REQUEST' }
    )
    original.stack = undefined
    jest.mocked(decodeToken).mockImplementation(() => {
      throw original
    })
    try {
      serveStats(new MeasureMetricsContext('stats-test', {}))
      const req = {
        query: {},
        headers: {},
        host: 'test-private-diagnostic.invalid',
        ip: '192.0.2.1',
        res: { writeHead: jest.fn(), end: jest.fn() }
      }
      mockHandlers.get(route)?.(req)
      expect(req.res.writeHead).toHaveBeenCalledWith(404, {})
      expect(output.join('\n')).not.toContain('test-private-diagnostic')
      expect(output.join('\n')).not.toContain('user:password')
      expect(output.join('\n')).not.toContain('?token=')
      expect(output).toHaveLength(1)
      expect(output[0]).toContain('Statistics request failed')
      expect(output[0]).toContain('Error')
      expect(output[0]).toContain('ERR_REQUEST')
      expect(output[0]).toContain('Request failed')
      if (route === 'GET /api/v1/statistics' || route === 'PUT /api/v1/manage') {
        expect(analytics).toHaveBeenCalledTimes(1)
        const reported = analytics.mock.calls[0][0]
        expect(reported).toBeInstanceOf(Error)
        expect(reported).not.toBe(original)
        expect(reported.stack).toBeDefined()
        expect(`${reported.message}\n${reported.stack ?? ''}`).not.toContain('test-private-diagnostic')
        expect(`${reported.message}\n${reported.stack ?? ''}`).not.toContain('user:password')
      } else expect(analytics).not.toHaveBeenCalled()
    } finally {
      if (previous === undefined) delete process.env.SERVER_SECRET
      else process.env.SERVER_SECRET = previous
      jest.restoreAllMocks()
    }
  }
)
