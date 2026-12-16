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
    const app = { use: jest.fn(() => app), listen: jest.fn(() => ({ close: jest.fn() })) }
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
  decodeToken: jest.fn()
}))

it.each(['GET /api/v1/overview', 'GET /api/v1/statistics', 'PUT /api/v1/statistics'])(
  'keeps private request diagnostics out of formatted output: %s',
  (route) => {
    const output: string[] = []
    const consoleError = jest.spyOn(console, 'error').mockImplementation((...args) => {
      output.push(format(...args))
    })
    const analytics = jest.spyOn(Analytics, 'handleError').mockImplementation(() => {})
    const on = jest.spyOn(process, 'on').mockReturnValue(process)
    const previous = process.env.SERVER_SECRET
    process.env.SERVER_SECRET = 'synthetic-server-secret'
    jest.mocked(decodeToken).mockImplementation(() => {
      throw new Error('test-private-diagnostic')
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
      expect(output).toEqual(['Statistics request failed'])
      expect(analytics).not.toHaveBeenCalled()
    } finally {
      if (previous === undefined) delete process.env.SERVER_SECRET
      else process.env.SERVER_SECRET = previous
      jest.restoreAllMocks()
      on.mockRestore()
      consoleError.mockRestore()
    }
  }
)
