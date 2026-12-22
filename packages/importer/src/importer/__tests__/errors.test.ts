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
    [new Error(MARKER, { cause: { code: MARKER } }), 'Unexpected error'],
    [Object.assign(new Error(MARKER), { code: MARKER }), 'Unexpected error'],
    [MARKER, 'Unexpected error'],
    [undefined, 'Unexpected error']
  ])('reduces %p to an allowed description', (error, description) => {
    expect(describeImportError(error)).toBe(description)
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
    [new Response('[]'), 'Empty upload response'],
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
