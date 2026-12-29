// SPDX-License-Identifier: EPL-2.0
import { MeasureMetricsContext } from '@hcengineering/core'
import { FallbackStorageAdapter } from '@hcengineering/server-storage'
import { format } from 'util'
import { start } from '..'

jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  mkdtempSync: () => jest.requireActual('os').tmpdir()
}))

it('logs invalid branding errors without the private input', () => {
  jest.useFakeTimers()
  const output: string[] = []
  jest.spyOn(console, 'error').mockImplementation((...args) => {
    output.push(format(...args))
  })
  const serviceUrl = 'https://service.invalid'
  const config: Parameters<typeof start>[1] = {
    storageAdapter: new FallbackStorageAdapter([]),
    accountsUrl: serviceUrl,
    uploadUrl: serviceUrl,
    filesUrl: serviceUrl,
    modelVersion: 'test',
    version: 'test',
    rekoniUrl: serviceUrl,
    telegramUrl: serviceUrl,
    gmailUrl: serviceUrl,
    calendarUrl: serviceUrl,
    collaboratorUrl: serviceUrl,
    brandingUrl: 'test-private-branding'
  }
  let shutdown: (() => void) | undefined
  try {
    shutdown = start(new MeasureMetricsContext('front-test', {}), config, 0)
    expect(output.join('\n')).not.toContain('test-private-branding')
    expect(output).toHaveLength(1)
    expect(output[0]).toContain('Invalid branding URL. Must be absolute URL.')
    expect(output[0]).toContain('TypeError')
    expect(output[0]).toContain('ERR_INVALID_URL')
    expect(output[0]).toContain('Invalid URL')
  } finally {
    shutdown?.()
    jest.useRealTimers()
    jest.restoreAllMocks()
  }
})
