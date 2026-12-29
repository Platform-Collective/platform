//
// Copyright © 2026 TraceX SAS.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//
import { MeasureMetricsContext, type WorkspaceUuid } from '@hcengineering/core'
import type { StorageAdapter } from '@hcengineering/server-core'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import sharp from 'sharp'

import { type Cache } from '../cache'
import { NotFoundError } from '../error'
import { createPreviewService, isLargeEnough, type PreviewService, type ThumbnailParams } from '../service'
import { type TemporaryDir } from '../tempdir'
import { type PreviewFile } from '../types'
import { transformImage } from '../utils/sharp'

const IMAGE = 'image/png'
const DOC = 'application/msword'

// Source image generation of the fake providers, controlled by tests
const mockGenerate = jest.fn()

jest.mock('../utils/sharp', () => ({ transformImage: jest.fn(async () => ({ contentType: 'image/webp' })) }))

// Embedded thumbnails and size limit of the fake document provider, controlled by tests
const mockEmbedded = jest.fn()
const mockDocLimits: { maxBlobSize?: number } = {}

jest.mock('../providers', () => {
  class FakeProvider {
    readonly prefix: string = ''
    supports (contentType: string): boolean {
      return this.prefix !== '' && contentType.startsWith(this.prefix)
    }

    async image (_ctx: unknown, _workspace: string, name: string): Promise<PreviewFile> {
      return await mockGenerate(name)
    }

    async metadata (): Promise<object> {
      return {}
    }
  }
  class ImageProvider extends FakeProvider {
    readonly prefix = 'image/'
  }
  class DocProvider extends FakeProvider {
    readonly prefix = 'application/msword'
    readonly selfLimited = true

    get maxBlobSize (): number | undefined {
      return mockDocLimits.maxBlobSize
    }

    async embeddedThumbnail (_ctx: unknown, _workspace: string, name: string): Promise<PreviewFile | undefined> {
      return await mockEmbedded(name)
    }
  }
  return {
    ImageProvider,
    DocProvider,
    PdfProvider: FakeProvider,
    VideoProvider: FakeProvider,
    FallbackProvider: FakeProvider
  }
})

jest.mock('../providers/octet', () => ({
  OctetStreamProvider: class {
    supports (): boolean {
      return false
    }
  }
}))

interface Generation {
  name: string
  resolve: () => void
  reject: (err: Error) => void
}

async function flush (): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20))
}

function thumbnailParams (width: number, format: ThumbnailParams['format'] = 'webp'): ThumbnailParams {
  return { fit: 'cover', format, width, height: width }
}

describe('PreviewService', () => {
  const ctx = new MeasureMetricsContext('test', {})
  const workspace = 'workspace' as WorkspaceUuid

  let generations: Generation[]
  let blobs: Map<string, string>
  let sizes: Map<string, number>
  let counter: number

  const noCache: Cache = {
    enabled: () => false,
    get: () => undefined,
    put: async (_key, value) => value,
    delete: () => {},
    close: async () => {}
  }

  function createService (concurrency: number, cache: Cache = noCache): PreviewService {
    const storage = {
      stat: jest.fn(async (_ctx: unknown, _ws: unknown, name: string) => {
        const contentType = blobs.get(name)
        return contentType !== undefined
          ? { contentType, etag: `etag-${name}`, size: sizes.get(name) ?? 1024 }
          : undefined
      })
    }
    const tempDir = { tmpFile: () => `/tmp/thumb-${counter++}`, rm: jest.fn() }
    return createPreviewService(
      storage as unknown as StorageAdapter,
      cache,
      tempDir as unknown as TemporaryDir,
      concurrency
    )
  }

  function running (): string[] {
    return generations.map((it) => it.name)
  }

  function complete (name: string): void {
    const index = generations.findIndex((it) => it.name === name)
    expect(index).not.toBe(-1)
    generations.splice(index, 1)[0].resolve()
  }

  beforeEach(() => {
    generations = []
    counter = 0
    blobs = new Map()
    sizes = new Map()
    mockDocLimits.maxBlobSize = undefined
    mockEmbedded.mockReset()
    mockEmbedded.mockResolvedValue(undefined)

    mockGenerate.mockReset()
    mockGenerate.mockImplementation(async (name: string) => {
      await new Promise<void>((resolve, reject) => {
        generations.push({ name, resolve, reject })
      })
      return { mimeType: 'image/png', filePath: `/tmp/source-${name}` }
    })
  })

  it('should reject with not found for a missing blob', async () => {
    const service = createService(10)

    await expect(service.thumbnail(ctx, workspace, 'missing', thumbnailParams(72))).rejects.toBeInstanceOf(
      NotFoundError
    )
    expect(mockGenerate).not.toHaveBeenCalled()
  })

  it('should return thumbnail', async () => {
    blobs.set('image', IMAGE)
    const service = createService(10)

    const promise = service.thumbnail(ctx, workspace, 'image', thumbnailParams(72))
    await flush()
    complete('image')

    await expect(promise).resolves.toEqual({ filePath: '/tmp/thumb-0', mimeType: 'image/webp' })
  })

  it('should generate source image once for thumbnails of different sizes and formats', async () => {
    blobs.set('doc', DOC)
    const service = createService(10)

    const promises = [
      service.thumbnail(ctx, workspace, 'doc', thumbnailParams(72)),
      service.thumbnail(ctx, workspace, 'doc', thumbnailParams(144)),
      service.thumbnail(ctx, workspace, 'doc', thumbnailParams(72, 'avif')),
      service.thumbnail(ctx, workspace, 'doc', thumbnailParams(72))
    ]
    await flush()

    expect(mockGenerate).toHaveBeenCalledTimes(1)
    complete('doc')

    const results = await Promise.all(promises)
    expect(results.every((it) => it !== undefined)).toBe(true)
    expect(mockGenerate).toHaveBeenCalledTimes(1)
  })

  it('should generate source images of different blobs independently', async () => {
    blobs.set('doc-1', DOC)
    blobs.set('doc-2', DOC)
    const service = createService(10)

    const promises = [
      service.thumbnail(ctx, workspace, 'doc-1', thumbnailParams(72)),
      service.thumbnail(ctx, workspace, 'doc-2', thumbnailParams(72))
    ]
    await flush()

    expect(running().sort()).toEqual(['doc-1', 'doc-2'])
    complete('doc-1')
    complete('doc-2')
    await Promise.all(promises)
  })

  it('should fail all waiting requests and retry on the next one', async () => {
    blobs.set('doc', DOC)
    const service = createService(10)

    const promises = [
      service.thumbnail(ctx, workspace, 'doc', thumbnailParams(72)),
      service.thumbnail(ctx, workspace, 'doc', thumbnailParams(144))
    ]
    await flush()
    generations.splice(0, 1)[0].reject(new Error('LibreOffice timed out'))

    const results = await Promise.allSettled(promises)
    expect(results.map((it) => it.status)).toEqual(['rejected', 'rejected'])
    expect(mockGenerate).toHaveBeenCalledTimes(1)

    // the failure is not remembered by the deduplication
    const retry = service.thumbnail(ctx, workspace, 'doc', thumbnailParams(72))
    await flush()
    expect(mockGenerate).toHaveBeenCalledTimes(2)
    complete('doc')
    await expect(retry).resolves.toBeDefined()
  })

  it('should limit concurrent generation of regular previews', async () => {
    const names = ['image-1', 'image-2', 'image-3', 'image-4', 'image-5']
    names.forEach((name) => blobs.set(name, IMAGE))
    const service = createService(2)

    const promises = names.map((name) => service.thumbnail(ctx, workspace, name, thumbnailParams(72)))
    await flush()
    expect(running()).toHaveLength(2)

    complete(running()[0])
    await flush()
    expect(running()).toHaveLength(2)
    expect(mockGenerate).toHaveBeenCalledTimes(3)

    while (mockGenerate.mock.calls.length < names.length || running().length > 0) {
      expect(running().length).toBeLessThanOrEqual(2)
      if (running().length > 0) {
        complete(running()[0])
      }
      await flush()
    }
    await expect(Promise.all(promises)).resolves.toHaveLength(names.length)
  })

  it('should not hold shared slots for self-limited providers', async () => {
    const docs = ['doc-1', 'doc-2', 'doc-3']
    docs.forEach((name) => blobs.set(name, DOC))
    blobs.set('image', IMAGE)
    const service = createService(1)

    // documents wait in the queue of their own provider
    const pending = docs.map((name) => service.thumbnail(ctx, workspace, name, thumbnailParams(72)))
    await flush()
    expect(running().sort()).toEqual(docs)

    // and do not block previews of other types meanwhile
    const image = service.thumbnail(ctx, workspace, 'image', thumbnailParams(72))
    await flush()
    expect(running()).toContain('image')
    complete('image')
    await expect(image).resolves.toBeDefined()

    docs.forEach(complete)
    await Promise.all(pending)
  })

  describe('embedded thumbnails', () => {
    const embedded: PreviewFile = { mimeType: 'image/jpeg', filePath: '/tmp/embedded', width: 256, height: 181 }
    const transform = transformImage as jest.MockedFunction<typeof transformImage>

    beforeEach(() => {
      blobs.set('doc', DOC)
      transform.mockClear()
    })

    it('should make small thumbnails from the embedded one without conversion', async () => {
      mockEmbedded.mockResolvedValue(embedded)
      const service = createService(10)

      await expect(service.thumbnail(ctx, workspace, 'doc', thumbnailParams(144))).resolves.toBeDefined()

      expect(mockGenerate).not.toHaveBeenCalled()
      expect(transform).toHaveBeenCalledWith('/tmp/embedded', expect.anything(), expect.anything())
    })

    it('should convert the document for large previews', async () => {
      mockEmbedded.mockResolvedValue(embedded)
      const service = createService(10)

      const promise = service.thumbnail(ctx, workspace, 'doc', thumbnailParams(1200))
      await flush()
      expect(mockEmbedded).not.toHaveBeenCalled()
      complete('doc')

      await promise
      expect(transform).toHaveBeenCalledWith('/tmp/source-doc', expect.anything(), expect.anything())
    })

    it('should convert the document when original size is requested', async () => {
      mockEmbedded.mockResolvedValue(embedded)
      const service = createService(10)

      const promise = service.thumbnail(ctx, workspace, 'doc', {
        fit: 'contain',
        format: 'webp',
        width: undefined,
        height: undefined
      })
      await flush()
      complete('doc')

      await promise
      expect(mockEmbedded).not.toHaveBeenCalled()
    })

    it.each(['cover', 'contain'] as const)(
      'should use embedded thumbnail when only width is requested (%s)',
      async (fit) => {
        mockEmbedded.mockResolvedValue(embedded)
        const service = createService(10)

        await expect(
          service.thumbnail(ctx, workspace, 'doc', { fit, format: 'webp', width: 200, height: undefined })
        ).resolves.toBeDefined()

        expect(mockGenerate).not.toHaveBeenCalled()
        expect(transform).toHaveBeenCalledWith('/tmp/embedded', expect.anything(), expect.anything())
      }
    )

    it('should use embedded thumbnail when only height is requested', async () => {
      mockEmbedded.mockResolvedValue(embedded)
      const service = createService(10)

      await expect(
        service.thumbnail(ctx, workspace, 'doc', { fit: 'cover', format: 'webp', width: undefined, height: 150 })
      ).resolves.toBeDefined()

      expect(mockGenerate).not.toHaveBeenCalled()
    })

    it('should convert the document when embedded thumbnail is shorter than requested height', async () => {
      // 256x181, so a width of 256 would be enough
      mockEmbedded.mockResolvedValue(embedded)
      const service = createService(10)

      const promise = service.thumbnail(ctx, workspace, 'doc', {
        fit: 'cover',
        format: 'webp',
        width: undefined,
        height: 200
      })
      await flush()
      complete('doc')

      await promise
      expect(transform).toHaveBeenCalledWith('/tmp/source-doc', expect.anything(), expect.anything())
    })

    it('should convert the document when wide embedded thumbnail is too short for the crop', async () => {
      mockEmbedded.mockResolvedValue({ ...embedded, width: 256, height: 100 })
      const service = createService(10)

      const promise = service.thumbnail(ctx, workspace, 'doc', thumbnailParams(200))
      await flush()
      expect(mockEmbedded).toHaveBeenCalledTimes(1)
      complete('doc')

      await promise
      expect(transform).toHaveBeenCalledWith('/tmp/source-doc', expect.anything(), expect.anything())
    })

    it('should use wide embedded thumbnail when it only has to fit into the box', async () => {
      mockEmbedded.mockResolvedValue({ ...embedded, width: 256, height: 100 })
      const service = createService(10)

      await service.thumbnail(ctx, workspace, 'doc', { fit: 'contain', format: 'webp', width: 200, height: 200 })

      expect(mockGenerate).not.toHaveBeenCalled()
      expect(transform).toHaveBeenCalledWith('/tmp/embedded', expect.anything(), expect.anything())
    })

    it('should convert the document when embedded thumbnail cannot be processed', async () => {
      mockEmbedded.mockResolvedValue(embedded)
      transform.mockRejectedValueOnce(new Error('VipsJpeg: Corrupt JPEG data'))
      const cache: Cache = { ...noCache, delete: jest.fn() }
      const service = createService(10, cache)

      const promise = service.thumbnail(ctx, workspace, 'doc', thumbnailParams(144))
      await flush()
      complete('doc')

      await expect(promise).resolves.toBeDefined()
      expect(transform).toHaveBeenNthCalledWith(1, '/tmp/embedded', expect.anything(), expect.anything())
      expect(transform).toHaveBeenNthCalledWith(2, '/tmp/source-doc', expect.anything(), expect.anything())
      // the broken embedded thumbnail is not used again
      expect(cache.delete).toHaveBeenCalledWith('embedded/workspace/doc')
    })

    it('should not fall back to conversion when making thumbnail of the converted image fails', async () => {
      transform.mockRejectedValueOnce(new Error('out of memory'))
      const service = createService(10)

      const promise = service.thumbnail(ctx, workspace, 'doc', thumbnailParams(144))
      await flush()
      complete('doc')

      await expect(promise).rejects.toThrow('out of memory')
      expect(mockGenerate).toHaveBeenCalledTimes(1)
    })

    it('should not mix up embedded thumbnail with the image of another blob', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'preview-service-test-'))
      try {
        const file = (name: string): string => {
          const path = join(dir, name)
          writeFileSync(path, name)
          return path
        }
        const entries = new Map<string, PreviewFile>()
        const cache: Cache = {
          ...noCache,
          enabled: () => true,
          get: (key) => entries.get(key),
          put: async (key, value) => {
            entries.set(key, value)
            return value
          },
          delete: (key) => entries.delete(key)
        }
        blobs.set('doc-embedded', DOC)
        mockGenerate.mockImplementation(async (name: string) => ({
          mimeType: 'image/png',
          filePath: file(`source-${name}`)
        }))
        mockEmbedded.mockImplementation(async (name: string) => ({ ...embedded, filePath: file(`embedded-${name}`) }))
        const service = createService(10, cache)

        // the full size image of `doc-embedded` is generated and cached
        await service.thumbnail(ctx, workspace, 'doc-embedded', thumbnailParams(1200))
        expect(transform).toHaveBeenLastCalledWith(
          join(dir, 'source-doc-embedded'),
          expect.anything(),
          expect.anything()
        )

        // and is not taken for the embedded thumbnail of `doc`
        await service.thumbnail(ctx, workspace, 'doc', thumbnailParams(144))
        expect(mockEmbedded).toHaveBeenCalledWith('doc')
        expect(transform).toHaveBeenLastCalledWith(join(dir, 'embedded-doc'), expect.anything(), expect.anything())
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it('should convert the document when embedded thumbnail is smaller than requested', async () => {
      mockEmbedded.mockResolvedValue({ ...embedded, width: 96, height: 64 })
      const service = createService(10)

      const promise = service.thumbnail(ctx, workspace, 'doc', thumbnailParams(144))
      await flush()
      complete('doc')

      await promise
      expect(transform).toHaveBeenCalledWith('/tmp/source-doc', expect.anything(), expect.anything())
    })

    it('should convert the document when there is no embedded thumbnail', async () => {
      const service = createService(10)

      const promise = service.thumbnail(ctx, workspace, 'doc', thumbnailParams(144))
      await flush()
      expect(mockEmbedded).toHaveBeenCalledTimes(1)
      complete('doc')

      await expect(promise).resolves.toBeDefined()
    })

    it('should read embedded thumbnail once for concurrent requests', async () => {
      mockEmbedded.mockImplementation(async () => {
        await flush()
        return embedded
      })
      const service = createService(10)

      await Promise.all([
        service.thumbnail(ctx, workspace, 'doc', thumbnailParams(72)),
        service.thumbnail(ctx, workspace, 'doc', thumbnailParams(144)),
        service.thumbnail(ctx, workspace, 'doc', thumbnailParams(180))
      ])

      expect(mockEmbedded).toHaveBeenCalledTimes(1)
      expect(mockGenerate).not.toHaveBeenCalled()
    })

    it('should prefer already generated full size image', async () => {
      mockEmbedded.mockResolvedValue(embedded)
      const entries = new Map<string, PreviewFile>()
      // keeps source images only, so every thumbnail is made again
      const cache: Cache = {
        ...noCache,
        get: (key) => entries.get(key),
        put: async (key, value) => {
          if (key.startsWith('image/')) entries.set(key, value)
          return value
        }
      }
      const service = createService(10, cache)
      // the cached file has to exist
      entries.set('image/workspace/doc', { mimeType: 'image/png', filePath: __filename })

      await service.thumbnail(ctx, workspace, 'doc', thumbnailParams(144))

      expect(mockEmbedded).not.toHaveBeenCalled()
      expect(mockGenerate).not.toHaveBeenCalled()
      expect(transform).toHaveBeenCalledWith(__filename, expect.anything(), expect.anything())
    })
  })

  describe('too large blobs', () => {
    beforeEach(() => {
      blobs.set('doc', DOC)
      sizes.set('doc', 10 * 1024)
      mockDocLimits.maxBlobSize = 1024
    })

    it('should not generate thumbnail', async () => {
      const service = createService(10)

      await expect(service.thumbnail(ctx, workspace, 'doc', thumbnailParams(144))).rejects.toBeInstanceOf(NotFoundError)
      await expect(service.thumbnail(ctx, workspace, 'doc', thumbnailParams(1200))).rejects.toBeInstanceOf(
        NotFoundError
      )
      expect(mockGenerate).not.toHaveBeenCalled()
    })

    it('should not generate thumbnail when embedded one cannot be processed', async () => {
      mockEmbedded.mockResolvedValue({ mimeType: 'image/jpeg', filePath: '/tmp/embedded', width: 256, height: 181 })
      ;(transformImage as jest.MockedFunction<typeof transformImage>).mockRejectedValueOnce(new Error('corrupted'))
      const service = createService(10)

      await expect(service.thumbnail(ctx, workspace, 'doc', thumbnailParams(144))).rejects.toBeInstanceOf(NotFoundError)
      expect(mockGenerate).not.toHaveBeenCalled()
    })

    it('should use embedded thumbnail for any size', async () => {
      mockEmbedded.mockResolvedValue({ mimeType: 'image/jpeg', filePath: '/tmp/embedded', width: 256, height: 181 })
      const service = createService(10)

      await expect(service.thumbnail(ctx, workspace, 'doc', thumbnailParams(144))).resolves.toBeDefined()
      await expect(service.thumbnail(ctx, workspace, 'doc', thumbnailParams(1200))).resolves.toBeDefined()
      expect(mockGenerate).not.toHaveBeenCalled()
    })

    it('should return empty metadata when there is no embedded thumbnail', async () => {
      const service = createService(10)

      await expect(service.metadata(ctx, workspace, 'doc')).resolves.toEqual({})
    })

    it('should return metadata of the embedded thumbnail', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'preview-service-test-'))
      try {
        const filePath = join(dir, 'embedded.jpeg')
        await sharp({ create: { width: 256, height: 181, channels: 3, background: '#808080' } })
          // stored rotated, so width and height in the header are swapped
          .withMetadata({ orientation: 6 })
          .jpeg()
          .toFile(filePath)
        mockEmbedded.mockResolvedValue({ mimeType: 'image/jpeg', filePath, width: 181, height: 256 })
        const service = createService(10)

        await expect(service.metadata(ctx, workspace, 'doc')).resolves.toEqual({
          thumbnail: expect.objectContaining({ width: 181, height: 256, blurhash: expect.any(String) })
        })
        expect(mockEmbedded).toHaveBeenCalledWith('doc')
        expect(mockGenerate).not.toHaveBeenCalled()
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it('should return empty metadata when embedded thumbnail cannot be read', async () => {
      mockEmbedded.mockResolvedValue({ mimeType: 'image/jpeg', filePath: '/tmp/missing', width: 256, height: 181 })
      const service = createService(10)

      await expect(service.metadata(ctx, workspace, 'doc')).resolves.toEqual({})
      expect(mockGenerate).not.toHaveBeenCalled()
    })

    it('should generate thumbnail for blobs within the limit', async () => {
      sizes.set('doc', 1024)
      const service = createService(10)

      const promise = service.thumbnail(ctx, workspace, 'doc', thumbnailParams(1200))
      await flush()
      complete('doc')

      await expect(promise).resolves.toBeDefined()
    })

    it('should not limit providers without maximum size', async () => {
      blobs.set('image', IMAGE)
      sizes.set('image', 100 * 1024 * 1024)
      const service = createService(10)

      const promise = service.thumbnail(ctx, workspace, 'image', thumbnailParams(72))
      await flush()
      complete('image')

      await expect(promise).resolves.toBeDefined()
    })
  })
})

describe('isLargeEnough', () => {
  const image = { width: 256, height: 100 }
  const params = (fit: ThumbnailParams['fit'], width?: number, height?: number): ThumbnailParams => ({
    fit,
    format: 'webp',
    width,
    height
  })

  it.each([
    ['cover', 200, 100, true],
    ['cover', 200, 200, false],
    ['cover', 300, 50, false],
    ['cover', 256, undefined, true],
    ['cover', 257, undefined, false],
    ['cover', undefined, 100, true],
    ['cover', undefined, 101, false],
    ['contain', 200, 200, true],
    ['contain', 300, 100, true],
    ['contain', 300, 200, false],
    ['contain', undefined, 150, false],
    ['cover', undefined, undefined, false],
    ['contain', undefined, undefined, false]
  ] as const)('%s %sx%s -> %s', (fit, width, height, expected) => {
    expect(isLargeEnough(image, params(fit, width, height))).toBe(expected)
  })

  it('should not accept image without known size', () => {
    expect(isLargeEnough({}, params('cover', 10, 10))).toBe(false)
  })
})
