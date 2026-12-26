// SPDX-License-Identifier: EPL-2.0

import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'
import type { StorageAdapter } from '@hcengineering/server-core'
import { MeasureMetricsContext, type WorkspaceIds } from '@hcengineering/core'
import * as yaml from 'js-yaml'
import { download } from '../dowloader'
import { describeImportError, ImportError } from '../errors'
import { FrontFileUploader } from '../frontUploader'
import { StorageFileUploader } from '../storageUploader'

const MARKER = 'private-marker'

function thrownBy (action: () => unknown): unknown {
  try {
    action()
  } catch (error) {
    return error
  }
}

describe('describeImportError', () => {
  it.each([
    [new ImportError('Account not found: Alex'), 'Account not found: Alex'],
    [new Error('fetch failed', { cause: { code: 'ENOTFOUND', message: MARKER } }), 'Network error (ENOTFOUND)'],
    [Object.assign(new Error(MARKER), { code: 'ENOENT', path: MARKER }), 'File error (ENOENT)'],
    [thrownBy(() => JSON.parse(`{"token": "${MARKER}`)), 'Invalid JSON'],
    [thrownBy(() => yaml.load(`title: ok\nowner: "${MARKER}\n`)), 'Invalid YAML in line 3'],
    [
      new PlatformError(new Status(Severity.ERROR, platform.status.AccountNotFound, { account: MARKER })),
      'Platform error (platform:status:AccountNotFound)'
    ],
    [new PlatformError(new Status(Severity.ERROR, MARKER as any, {})), 'Platform error'],
    [MARKER, 'Unexpected error'],
    [undefined, 'Unexpected error']
  ])('reduces %p to an allowed description', (error, description) => {
    expect(describeImportError(error)).toBe(description)
  })

  const position = String.raw`importer/src/importer/__tests__/errors\.test\.ts:\d+:\d+`

  const installed = Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace')
  const current = (): PropertyDescriptor | undefined => Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace')

  beforeEach(() => {
    // Jest installs its own stack formatter, the import tool and the services do not
    Reflect.deleteProperty(Error, 'prepareStackTrace')
  })

  afterEach(() => {
    if (installed !== undefined) Object.defineProperty(Error, 'prepareStackTrace', installed)
  })

  it('adds the class and the real code positions of an unknown error', () => {
    const forged = `${MARKER}\n    at ${MARKER} (/app/packages/${MARKER}/lib/${MARKER}.js:1:1)\n    at ${MARKER}`
    const failures = {
      [MARKER]: () => {
        throw Object.assign(new TypeError(forged), { code: MARKER })
      }
    }
    const error = thrownBy(failures[MARKER]) as Error

    const description = describeImportError(error)
    expect(description).toMatch(new RegExp(`^Unexpected error \\(TypeError at ${position} < ${position}`))
    expect(description).not.toContain(MARKER)
    expect(description).not.toContain('\n')
    // The second log entry for the same error is as useful as the first one, and its stack stays readable
    expect(describeImportError(error)).toBe(description)
    expect(error.stack).toContain('errors.test.ts')
    expect(current()).toBeUndefined()
  })

  it('restores the formatter of Node.js exactly and lets it format the stack', () => {
    const property = {
      configurable: true,
      enumerable: false,
      writable: true,
      value: function ErrorPrepareStackTrace () {
        return 'formatted by Node.js'
      }
    }
    Object.defineProperty(Error, 'prepareStackTrace', property)
    const error = new Error(MARKER)
    expect(describeImportError(error)).toMatch(new RegExp(`^Unexpected error \\(Error at ${position}`))
    expect(error.stack).toBe('formatted by Node.js')
    expect(current()).toEqual(property)
  })

  it('leaves the stack formatter of the application alone', () => {
    const formatter = jest.fn(() => 'formatted by the application')
    Error.prepareStackTrace = formatter
    const property = current()
    const error = new Error(MARKER)
    expect(describeImportError(error)).toBe('Unexpected error (Error)')
    expect(formatter).not.toHaveBeenCalled()
    expect(current()).toEqual(property)
    expect(error.stack).toBe('formatted by the application')
  })

  it('does not trust a formatted stack or the name of an error', () => {
    const error = Object.assign(new Error(MARKER), { name: MARKER })
    error.stack = `Error: ${MARKER}\n    at ${MARKER} (/app/packages/importer/lib/${MARKER}.js:1:1)`
    expect(describeImportError(error)).toBe('Unexpected error (Error)')
  })
})

describe('file transfer failures', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('reports only the status of a failed download', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(MARKER, { status: 403, statusText: MARKER }))
    const failure = await download(`https://files.example.test/${MARKER}`).catch((error) => error)
    expect(failure).toBeInstanceOf(ImportError)
    expect(failure.message).toBe('HTTP 403')
  })

  it.each([
    [new Response(MARKER, { status: 413, statusText: MARKER }), 'HTTP 413'],
    [new Response(`{"token": "${MARKER}`), 'Invalid upload response'],
    [new Response('null'), 'Invalid upload response'],
    [new Response('[]'), 'Invalid upload response'],
    [new Response('[null]'), 'Invalid upload response'],
    [new Response('[{}]'), 'Invalid upload response'],
    [new Response('[{"id": ""}]'), 'Invalid upload response'],
    [new Response('[{"id": 1}]'), 'Invalid upload response'],
    [new Response('{"0": {"id": "blob"}}'), 'Invalid upload response'],
    [Response.json([{ key: 'file', error: MARKER }]), 'Rejected by the server']
  ])('reports a fixed reason for a failed upload (%#)', async (response, error) => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(response)
    const uploader = new FrontFileUploader('https://front.example.test', 'workspace', 'workspace', MARKER)
    await expect(uploader.uploadFile('file', new Blob([]))).resolves.toEqual({ success: false, error })
  })

  it('does not pass on the message of a storage error', async () => {
    const storage = { put: jest.fn().mockRejectedValue(new Error(MARKER, { cause: { code: 'ECONNRESET' } })) }
    const ctx = new MeasureMetricsContext('test', {})
    const uploader = new StorageFileUploader(ctx, storage as unknown as StorageAdapter, {} as unknown as WorkspaceIds)
    await expect(uploader.uploadFile('file', new Blob([]))).resolves.toEqual({
      success: false,
      error: 'Network error (ECONNRESET)'
    })
  })
})
