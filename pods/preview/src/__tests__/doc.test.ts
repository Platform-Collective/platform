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
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { Readable } from 'stream'

import { DocProvider, type DocProviderOptions } from '../providers/doc'
import { type TemporaryDir } from '../tempdir'
import { docToPdf } from '../utils/libreoffice'
import { makeZip } from './zip-helper'

jest.mock('../utils/libreoffice', () => ({ docToPdf: jest.fn() }))
jest.mock('../utils/pdf', () => ({ pdfToImage: jest.fn(async (_ctx: unknown, pdfFile: string) => pdfFile + '.png') }))
jest.mock('../metadata', () => ({
  getImageMetadata: jest.fn(async () => ({ width: 100, height: 200 })),
  // an image is expected to start with a marker
  decodeImageSize: jest.fn(async (image: Buffer) =>
    image.toString().startsWith('IMG') ? { width: 256, height: 181 } : undefined
  )
}))

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const workspace = 'workspace' as WorkspaceUuid

interface Conversion {
  docFile: string
  options: { timeoutMs?: number }
  resolve: () => void
  reject: (err: Error) => void
}

// Gives conversions that must not start a chance to start
async function settle (): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 50))
}

describe('DocProvider', () => {
  const ctx = new MeasureMetricsContext('test', {})
  const mockDocToPdf = docToPdf as jest.MockedFunction<typeof docToPdf>

  let conversions: Conversion[]
  let storage: { get: jest.Mock, partial: jest.Mock }
  let blob: Buffer
  let tempDir: { tmpFile: jest.Mock, rm: jest.Mock }
  let counter: number
  let dir: string

  const tmp = (name: string): string => join(dir, name)

  // Waits until the given number of conversions has been started. Blobs are written to real files
  // before the conversion, so there is no fixed delay after which it is guaranteed to start.
  async function started (count: number): Promise<void> {
    const deadline = Date.now() + 4000
    while (conversions.length < count && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    expect(conversions).toHaveLength(count)
  }

  function createProvider (options?: DocProviderOptions): DocProvider {
    return new DocProvider(storage as unknown as StorageAdapter, tempDir as unknown as TemporaryDir, options)
  }

  beforeEach(() => {
    conversions = []
    counter = 0
    dir = mkdtempSync(join(tmpdir(), 'doc-provider-test-'))
    blob = Buffer.from('content')
    storage = {
      get: jest.fn(async () => Readable.from([blob])),
      partial: jest.fn(async (_ctx: unknown, _ws: unknown, _name: string, offset: number, length: number) =>
        Readable.from([blob.subarray(offset, offset + length)])
      )
    }
    tempDir = { tmpFile: jest.fn(() => tmp(`tmp-${counter++}`)), rm: jest.fn() }

    mockDocToPdf.mockReset()
    mockDocToPdf.mockImplementation(async (_ctx, docFile, options = {}) => {
      await new Promise<void>((resolve, reject) => {
        conversions.push({ docFile, options, resolve, reject })
      })
      return docFile.replace(/\.[^.]+$/, '.pdf')
    })
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('should limit itself', () => {
    expect(createProvider().selfLimited).toBe(true)
  })

  it('should convert document to png', async () => {
    const provider = createProvider()

    const promise = provider.image(ctx, workspace, 'blob', XLSX)
    await started(1)
    expect(conversions[0].docFile).toBe(tmp('tmp-0.xlsx'))
    conversions[0].resolve()

    await expect(promise).resolves.toEqual({ mimeType: 'image/png', filePath: tmp('tmp-0.pdf.png') })
    // intermediate files are scheduled for removal, the result is not
    expect(tempDir.rm).toHaveBeenCalledWith(tmp('tmp-0.xlsx'), tmp('tmp-0.pdf'))
    expect(tempDir.rm.mock.calls.flat()).not.toContain(tmp('tmp-0.pdf.png'))
  })

  it('should pass conversion timeout to LibreOffice', async () => {
    const provider = createProvider({ timeoutMs: 1234 })

    const promise = provider.image(ctx, workspace, 'blob', XLSX)
    await started(1)
    expect(conversions[0].options).toEqual({ timeoutMs: 1234, firstPageOnly: undefined })
    conversions[0].resolve()
    await promise
  })

  it('should not run more conversions than allowed', async () => {
    const provider = createProvider({ concurrency: 2 })

    const promises = [1, 2, 3, 4, 5].map((i) => provider.image(ctx, workspace, `blob-${i}`, XLSX))
    await started(2)
    await settle()

    expect(conversions).toHaveLength(2)
    // queued documents are not even downloaded
    expect(storage.get).toHaveBeenCalledTimes(2)

    conversions[0].resolve()
    await started(3)
    await settle()
    expect(conversions).toHaveLength(3)
    expect(storage.get).toHaveBeenCalledTimes(3)

    for (let count = 3; count <= 5; count++) {
      await started(count)
      conversions[count - 1].resolve()
    }
    conversions[1].resolve()

    await expect(Promise.all(promises)).resolves.toHaveLength(5)
  })

  it('should release the slot when conversion fails', async () => {
    const provider = createProvider({ concurrency: 1 })

    const failed = provider.image(ctx, workspace, 'blob-1', XLSX)
    const next = provider.image(ctx, workspace, 'blob-2', XLSX)
    await started(1)
    await settle()
    expect(conversions).toHaveLength(1)

    conversions[0].reject(new Error('LibreOffice timed out'))
    await expect(failed).rejects.toThrow('LibreOffice timed out')
    // all temporary files of the failed conversion are scheduled for removal
    expect(tempDir.rm.mock.calls.flat()).toEqual(
      expect.arrayContaining([tmp('tmp-0.xlsx'), tmp('tmp-0.pdf'), tmp('tmp-0.png')])
    )

    await started(2)
    conversions[1].resolve()
    await expect(next).resolves.toMatchObject({ mimeType: 'image/png' })
  })

  it('should limit metadata requests as well', async () => {
    const provider = createProvider({ concurrency: 1 })

    const image = provider.image(ctx, workspace, 'blob-1', XLSX)
    const metadata = provider.metadata(ctx, workspace, 'blob-2', XLSX)
    await started(1)
    await settle()
    expect(conversions).toHaveLength(1)

    conversions[0].resolve()
    await image
    await started(2)
    conversions[1].resolve()

    await expect(metadata).resolves.toEqual({ thumbnail: { width: 100, height: 200 } })
  })

  it('should pass first page option to LibreOffice', async () => {
    const provider = createProvider({ firstPageOnly: true })

    const promise = provider.image(ctx, workspace, 'blob', XLSX)
    await started(1)
    expect(conversions[0].options).toMatchObject({ firstPageOnly: true })
    conversions[0].resolve()
    await promise
  })

  it('should expose maximum blob size', () => {
    expect(createProvider({ maxBlobSize: 1024 }).maxBlobSize).toBe(1024)
    expect(createProvider().maxBlobSize).toBeUndefined()
  })

  describe('embedded thumbnail', () => {
    const ODT = 'application/vnd.oasis.opendocument.text'
    const image = Buffer.from('IMG thumbnail')
    const content = { name: 'content.xml', data: Buffer.alloc(200 * 1024, 'content '), stored: true }

    it('should extract thumbnail of OOXML document', async () => {
      blob = makeZip([content, { name: 'docProps/thumbnail.jpeg', data: image }])
      const provider = createProvider()

      const thumbnail = await provider.embeddedThumbnail(ctx, workspace, 'blob', XLSX, blob.length)

      expect(thumbnail).toEqual({ mimeType: 'image/jpeg', filePath: tmp('tmp-0.jpeg'), width: 256, height: 181 })
      expect(readFileSync(tmp('tmp-0.jpeg')).equals(image)).toBe(true)
    })

    it('should extract thumbnail of OpenDocument', async () => {
      blob = makeZip([content, { name: 'Thumbnails/thumbnail.png', data: image }])
      const provider = createProvider()

      const thumbnail = await provider.embeddedThumbnail(ctx, workspace, 'blob', ODT, blob.length)

      expect(thumbnail).toMatchObject({ mimeType: 'image/png', filePath: tmp('tmp-0.png') })
    })

    it('should neither download nor convert the document', async () => {
      blob = makeZip([content, { name: 'docProps/thumbnail.jpeg', data: image }])
      const provider = createProvider()

      await provider.embeddedThumbnail(ctx, workspace, 'blob', XLSX, blob.length)

      expect(storage.get).not.toHaveBeenCalled()
      expect(mockDocToPdf).not.toHaveBeenCalled()
      const downloaded = storage.partial.mock.calls.reduce((sum, call) => sum + (call[4] as number), 0)
      expect(downloaded).toBeLessThan(blob.length / 2)
    })

    it('should return undefined when document has no thumbnail', async () => {
      blob = makeZip([content])
      const provider = createProvider()

      await expect(provider.embeddedThumbnail(ctx, workspace, 'blob', XLSX, blob.length)).resolves.toBeUndefined()
    })

    it('should return undefined when thumbnail is not a supported image', async () => {
      blob = makeZip([content, { name: 'docProps/thumbnail.jpeg', data: Buffer.from('not an image') }])
      const provider = createProvider()

      await expect(provider.embeddedThumbnail(ctx, workspace, 'blob', XLSX, blob.length)).resolves.toBeUndefined()
    })

    it('should return undefined for formats without embedded thumbnails', async () => {
      const provider = createProvider()

      await expect(
        provider.embeddedThumbnail(ctx, workspace, 'blob', 'application/msword', 100)
      ).resolves.toBeUndefined()
      await expect(provider.embeddedThumbnail(ctx, workspace, 'blob', 'text/plain', 100)).resolves.toBeUndefined()
      expect(storage.partial).not.toHaveBeenCalled()
    })

    it('should return undefined when disabled', async () => {
      blob = makeZip([content, { name: 'docProps/thumbnail.jpeg', data: image }])
      const provider = createProvider({ embeddedThumbnails: false })

      await expect(provider.embeddedThumbnail(ctx, workspace, 'blob', XLSX, blob.length)).resolves.toBeUndefined()
      expect(storage.partial).not.toHaveBeenCalled()
    })

    it('should not read more embedded thumbnails at once than allowed', async () => {
      blob = makeZip([content, { name: 'docProps/thumbnail.jpeg', data: image }])
      let active = 0
      let maxActive = 0
      storage.partial.mockImplementation(
        async (_ctx: unknown, _ws: unknown, _name: string, offset: number, length: number) => {
          active++
          maxActive = Math.max(maxActive, active)
          await new Promise((resolve) => setTimeout(resolve, 10))
          active--
          return Readable.from([blob.subarray(offset, offset + length)])
        }
      )
      const provider = createProvider({ embeddedConcurrency: 2 })

      const names = ['blob-1', 'blob-2', 'blob-3', 'blob-4', 'blob-5']
      const thumbnails = await Promise.all(
        names.map((name) => provider.embeddedThumbnail(ctx, workspace, name, XLSX, blob.length))
      )

      expect(thumbnails.every((it) => it !== undefined)).toBe(true)
      expect(new Set(storage.partial.mock.calls.map((call) => call[2]))).toEqual(new Set(names))
      expect(maxActive).toBe(2)
    })

    it('should not wait for conversions to read embedded thumbnail', async () => {
      blob = makeZip([content, { name: 'docProps/thumbnail.jpeg', data: image }])
      const provider = createProvider({ concurrency: 1 })

      const conversion = provider.image(ctx, workspace, 'other', XLSX)
      await started(1)

      await expect(provider.embeddedThumbnail(ctx, workspace, 'blob', XLSX, blob.length)).resolves.toBeDefined()
      conversions[0].resolve()
      await conversion
    })

    it('should return undefined when storage fails', async () => {
      storage.partial.mockRejectedValue(new Error('storage is down'))
      const provider = createProvider()

      await expect(provider.embeddedThumbnail(ctx, workspace, 'blob', XLSX, 1000)).resolves.toBeUndefined()
    })
  })
})
