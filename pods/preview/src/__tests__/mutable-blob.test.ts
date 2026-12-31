// SPDX-License-Identifier: EPL-2.0

import { type Blob, MeasureMetricsContext, type WorkspaceUuid } from '@hcengineering/core'
import { type StorageAdapter } from '@hcengineering/server-core'

import { type Cache } from '../cache'
import { NotFoundError } from '../error'
import { createPreviewService, type ThumbnailParams } from '../service'
import { type TemporaryDir } from '../tempdir'
import { type PreviewFile } from '../types'
import { transformImage } from '../utils/sharp'

jest.mock('../utils/sharp', () => ({
  transformImage: jest.fn(async () => ({ contentType: 'image/png' }))
}))
jest.mock('../providers', () => {
  class Provider {
    supports (): boolean {
      return true
    }

    async image (): Promise<PreviewFile> {
      return { filePath: __filename, mimeType: 'image/png' }
    }
  }
  return {
    ImageProvider: Provider,
    DocProvider: Provider,
    PdfProvider: Provider,
    VideoProvider: Provider,
    FallbackProvider: Provider
  }
})
jest.mock('../providers/octet', () => ({ OctetStreamProvider: jest.fn() }))

const ctx = new MeasureMetricsContext('preview-test', {})
const workspace = '00000000-0000-4000-8000-00000000000a' as WorkspaceUuid
const params: ThumbnailParams = { fit: 'cover', format: 'png', width: 64, height: 64 }

function createService (stat: () => Promise<Blob | undefined>): ReturnType<typeof createPreviewService> {
  const files = new Map<string, PreviewFile>()
  const cache = {
    get: (key: string) => files.get(key),
    put: async (key: string, value: PreviewFile) => {
      files.set(key, value)
      return value
    },
    delete: (key: string) => {
      files.delete(key)
    },
    close: () => {}
  } as unknown as Cache
  const storage = { stat } as unknown as StorageAdapter
  return createPreviewService(storage, cache, { tmpFile: () => __filename } as unknown as TemporaryDir)
}

function blob (etag: string): Blob {
  return { etag, contentType: 'image/png' } as unknown as Blob
}

beforeEach(() => {
  jest.clearAllMocks()
})

it('renders the workspace logo again after it is replaced in place', async () => {
  let etag = '"first"'
  const service = createService(async () => blob(etag))

  await service.thumbnail(ctx, workspace, 'logo', params)
  await service.thumbnail(ctx, workspace, 'logo', params)
  expect(transformImage).toHaveBeenCalledTimes(1)

  etag = '"second"'
  await service.thumbnail(ctx, workspace, 'logo', params)
  expect(transformImage).toHaveBeenCalledTimes(2)
})

it('does not serve a cached workspace logo after it is removed', async () => {
  let current: Blob | undefined = blob('first')
  const service = createService(async () => current)

  await service.thumbnail(ctx, workspace, 'logo', params)
  current = undefined
  await expect(service.thumbnail(ctx, workspace, 'logo', params)).rejects.toThrow(NotFoundError)
})

it('serves ordinary blobs from the cache without an extra stat', async () => {
  const stat = jest.fn(async () => blob('first'))
  const service = createService(stat)

  await service.thumbnail(ctx, workspace, 'image-id', params)
  await service.thumbnail(ctx, workspace, 'image-id', params)
  expect(stat).toHaveBeenCalledTimes(1)
})
