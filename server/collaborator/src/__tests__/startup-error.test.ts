// SPDX-License-Identifier: EPL-2.0
import { MeasureMetricsContext } from '@hcengineering/core'
import { buildStorageFromConfig, FallbackStorageAdapter } from '@hcengineering/server-storage'
import { format } from 'util'
import { start } from '../server'
import { startCollaborator } from '../starter'

jest.mock('../config', () => ({ __esModule: true, default: {} }))
jest.mock('../server', () => ({ start: jest.fn() }))
jest.mock('@hcengineering/server-storage', () => ({
  ...jest.requireActual('@hcengineering/server-storage'),
  buildStorageFromConfig: jest.fn()
}))

it.each([false, true])('logs sanitized startup diagnostics (storage allocated: %s)', async (allocated) => {
  const adapter = new FallbackStorageAdapter([])
  const cleanupError = Object.assign(
    new Error('Cleanup failed for https://user:password@example.com/path?token=test-private-cleanup'),
    { code: 'ERR_CLEANUP' }
  )
  const startupError = Object.assign(
    new Error('Startup failed for https://user:password@example.com/path?token=test-private-startup'),
    { code: 'ERR_STARTUP' }
  )
  const close = jest.spyOn(adapter, 'close').mockRejectedValue(cleanupError)
  if (allocated) {
    jest.mocked(buildStorageFromConfig).mockReturnValue(adapter)
  } else {
    jest.mocked(buildStorageFromConfig).mockImplementation(() => {
      throw startupError
    })
  }
  jest.mocked(start).mockRejectedValue(startupError)
  const previousStorage = process.env.STORAGE_CONFIG
  process.env.STORAGE_CONFIG = 'minio|https://storage.invalid'
  const output: string[] = []
  jest.spyOn(console, 'error').mockImplementation((...args) => {
    output.push(format(...args))
  })
  const exit = jest.spyOn(process, 'exit').mockImplementation(() => undefined as never)
  const previousExit = process.exitCode
  try {
    await expect(startCollaborator(new MeasureMetricsContext('collaborator-test', {}))).resolves.toBeUndefined()
    expect(process.exitCode).toBe(1)
    expect(exit).toHaveBeenCalledWith(1)
    expect(close).toHaveBeenCalledTimes(allocated ? 1 : 0)
    expect(output.join('\n')).not.toContain('test-private-')
    expect(output.join('\n')).not.toContain('user:password')
    expect(output.join('\n')).not.toContain('?token=')
    expect(output).toHaveLength(allocated ? 2 : 1)
    expect(output[0]).toContain('Collaborator startup failed')
    expect(output[0]).toContain('ERR_STARTUP')
    expect(output[0]).toContain('Startup failed')
    if (allocated) {
      expect(output[1]).toContain('Collaborator storage cleanup failed')
      expect(output[1]).toContain('ERR_CLEANUP')
      expect(output[1]).toContain('Cleanup failed')
    }
  } finally {
    if (previousStorage === undefined) delete process.env.STORAGE_CONFIG
    else process.env.STORAGE_CONFIG = previousStorage
    process.exitCode = previousExit
    jest.restoreAllMocks()
  }
})

it('sanitizes process error handlers after startup', async () => {
  const adapter = new FallbackStorageAdapter([])
  jest.mocked(buildStorageFromConfig).mockReturnValue(adapter)
  jest.mocked(start).mockResolvedValue(jest.fn())
  const previousStorage = process.env.STORAGE_CONFIG
  process.env.STORAGE_CONFIG = 'minio|https://storage.invalid'
  const output: string[] = []
  jest.spyOn(console, 'error').mockImplementation((...args) => output.push(format(...args)))
  const on = jest.spyOn(process, 'on').mockReturnValue(process)
  try {
    await startCollaborator(new MeasureMetricsContext('collaborator-test', {}))
    for (const event of ['uncaughtException', 'unhandledRejection']) {
      const handler = on.mock.calls.find(([name]) => name === event)?.[1] as ((reason: unknown) => void) | undefined
      expect(handler).toBeDefined()
      handler?.(new Error('Failure at https://user:synthetic-secret@example.com/path?token=synthetic-secret'))
    }
    expect(output.join('\n')).toContain('Failure at https://example.com/path')
    expect(output.join('\n')).not.toContain('synthetic-secret')
  } finally {
    if (previousStorage === undefined) delete process.env.STORAGE_CONFIG
    else process.env.STORAGE_CONFIG = previousStorage
    jest.restoreAllMocks()
  }
})
