// SPDX-License-Identifier: EPL-2.0
import { setImmediate } from 'timers/promises'
import { format } from 'util'
import { createServer } from '../server'

jest.mock('../config', () => ({ __esModule: true, default: { ServiceID: 'link-preview-test' } }))
jest.mock('../server', () => ({ createServer: jest.fn(), listen: jest.fn() }))
jest.mock('@hcengineering/analytics-service', () => ({ configureAnalytics: jest.fn() }))
jest.mock('@hcengineering/server-core', () => ({ initStatisticsContext: jest.fn() }))

it('keeps startup diagnostics out of console output', async () => {
  jest.mocked(createServer).mockRejectedValue(new Error('test-private-link-preview-startup'))
  const output: string[] = []
  jest.spyOn(console, 'error').mockImplementation((...args) => {
    output.push(format(...args))
  })
  try {
    await import('../index')
    await setImmediate()
    expect(createServer).toHaveBeenCalledTimes(1)
    expect(output.join('\n')).not.toContain('test-private-link-preview-startup')
    expect(output).toEqual(['Link preview startup failed'])
  } finally {
    jest.restoreAllMocks()
  }
})
