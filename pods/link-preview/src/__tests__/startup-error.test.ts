// SPDX-License-Identifier: EPL-2.0
import { setImmediate } from 'timers/promises'
import { format } from 'util'
import { createServer } from '../server'

jest.mock('../config', () => ({ __esModule: true, default: { ServiceID: 'link-preview-test' } }))
jest.mock('../server', () => ({ createServer: jest.fn(), listen: jest.fn() }))
jest.mock('@hcengineering/analytics-service', () => ({ configureAnalytics: jest.fn() }))
jest.mock('@hcengineering/server-core', () => ({ initStatisticsContext: jest.fn() }))

it('logs sanitized startup diagnostics', async () => {
  jest.mocked(createServer).mockRejectedValue(
    Object.assign(new Error('Startup failed for https://user:password@example.com/path?token=test-private-startup'), {
      code: 'ERR_STARTUP'
    })
  )
  const output: string[] = []
  jest.spyOn(console, 'error').mockImplementation((...args) => {
    output.push(format(...args))
  })
  try {
    await import('../index')
    await setImmediate()
    expect(createServer).toHaveBeenCalledTimes(1)
    expect(output.join('\n')).not.toContain('test-private-startup')
    expect(output.join('\n')).not.toContain('user:password')
    expect(output.join('\n')).not.toContain('?token=')
    expect(output).toHaveLength(1)
    expect(output[0]).toContain('Link preview startup failed')
    expect(output[0]).toContain('Error')
    expect(output[0]).toContain('ERR_STARTUP')
    expect(output[0]).toContain('Startup failed for https://example.com/path')
  } finally {
    jest.restoreAllMocks()
  }
})
