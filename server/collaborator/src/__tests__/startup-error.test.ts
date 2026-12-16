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

it.each([false, true])('omits private startup diagnostics (storage allocated: %s)', async (allocated) => {
  const adapter = new FallbackStorageAdapter([])
  const close = jest.spyOn(adapter, 'close').mockRejectedValue(new Error('test-private-cleanup'))
  jest.mocked(buildStorageFromConfig).mockReturnValue(adapter)
  jest.mocked(start).mockRejectedValue(new Error('test-private-startup'))
  const previousStorage = process.env.STORAGE_CONFIG
  process.env.STORAGE_CONFIG = allocated ? 'minio|https://storage.invalid' : 'test-private-storage'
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
    const expected = ['Collaborator startup failed']
    if (allocated) expected.push('Collaborator storage cleanup failed')
    expect(output).toEqual(expected)
  } finally {
    if (previousStorage === undefined) delete process.env.STORAGE_CONFIG
    else process.env.STORAGE_CONFIG = previousStorage
    process.exitCode = previousExit
    jest.restoreAllMocks()
  }
})
