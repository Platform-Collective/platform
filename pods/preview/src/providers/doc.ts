//
// Copyright © 2025 Hardcore Engineering Inc.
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

import { type MeasureContext, type WorkspaceUuid, RateLimiter } from '@hcengineering/core'
import type { StorageAdapter } from '@hcengineering/server-core'

import { createWriteStream } from 'fs'
import { writeFile } from 'fs/promises'
import { pipeline } from 'stream/promises'

import { streamToBuffer } from '../cache'
import { decodeImageSize, getImageMetadata } from '../metadata'
import { TemporaryDir } from '../tempdir'
import { type PreviewFile, type PreviewMetadata, type PreviewProvider } from '../types'
import { pdfToImage } from '../utils/pdf'
import { docToPdf, type DocToPdfOptions } from '../utils/libreoffice'
import { readZipEntry } from '../utils/zip'

// MS Office
const DOCX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const DOC_MIME_TYPE = 'application/msword'
const PPTX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
const PPT_MIME_TYPE = 'application/vnd.ms-powerpoint'
const XLSX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const XLS_MIME_TYPE = 'application/vnd.ms-excel'
// Open Office
const ODT_MIME_TYPE = 'application/vnd.oasis.opendocument.text'
const ODS_MIME_TYPE = 'application/vnd.oasis.opendocument.spreadsheet'
const ODP_MIME_TYPE = 'application/vnd.oasis.opendocument.presentation'
// RTF
const RTF_MIME_TYPE_1 = 'application/rtf'
const RTF_MIME_TYPE_2 = 'text/rtf'
// JSON
const JSON_MIME_TYPE = 'application/json'
const YAML_MIME_TYPE = 'application/yaml'

const extensions: Record<string, string> = {
  [DOCX_MIME_TYPE]: '.docx',
  [DOC_MIME_TYPE]: '.doc',
  [PPTX_MIME_TYPE]: '.pptx',
  [PPT_MIME_TYPE]: '.ppt',
  [XLSX_MIME_TYPE]: '.xlsx',
  [XLS_MIME_TYPE]: '.xls',
  [RTF_MIME_TYPE_1]: '.rtf',
  [RTF_MIME_TYPE_2]: '.rtf',
  [ODT_MIME_TYPE]: '.odt',
  [ODS_MIME_TYPE]: '.ods',
  [ODP_MIME_TYPE]: '.odp',
  [JSON_MIME_TYPE]: '.json',
  [YAML_MIME_TYPE]: '.yaml'
}

// Thumbnails stored in zip based documents by the application that saved them
const embeddedThumbnails: Record<string, string[]> = {
  [DOCX_MIME_TYPE]: ['docProps/thumbnail.jpeg', 'docProps/thumbnail.png'],
  [PPTX_MIME_TYPE]: ['docProps/thumbnail.jpeg', 'docProps/thumbnail.png'],
  [XLSX_MIME_TYPE]: ['docProps/thumbnail.jpeg', 'docProps/thumbnail.png'],
  [ODT_MIME_TYPE]: ['Thumbnails/thumbnail.png'],
  [ODS_MIME_TYPE]: ['Thumbnails/thumbnail.png'],
  [ODP_MIME_TYPE]: ['Thumbnails/thumbnail.png']
}

const MAX_EMBEDDED_THUMBNAIL_SIZE = 4 * 1024 * 1024

function getFileExtension (contentType: string): string {
  const mimeType = contentType.split(';')[0].trim().toLowerCase()
  return extensions[mimeType] ?? ''
}

export interface DocProviderOptions extends DocToPdfOptions {
  // maximum number of LibreOffice processes running at the same time
  concurrency?: number
  // use thumbnails stored inside of documents
  embeddedThumbnails?: boolean
  // maximum number of embedded thumbnails read and decoded at the same time
  embeddedConcurrency?: number
  // documents larger than this size in bytes are not converted
  maxBlobSize?: number
}

export class DocProvider implements PreviewProvider {
  readonly selfLimited = true
  readonly maxBlobSize: number | undefined
  private readonly limiter: RateLimiter
  // Reading embedded thumbnails is much cheaper than conversion, but still takes storage requests,
  // unzipping and decoding, so it has its own limit and does not wait for LibreOffice slots
  private readonly embeddedLimiter: RateLimiter

  constructor (
    private readonly storage: StorageAdapter,
    private readonly tempDir: TemporaryDir,
    private readonly options: DocProviderOptions = {}
  ) {
    this.limiter = new RateLimiter(options.concurrency ?? 2)
    this.embeddedLimiter = new RateLimiter(options.embeddedConcurrency ?? 4)
    this.maxBlobSize = options.maxBlobSize
  }

  async embeddedThumbnail (
    ctx: MeasureContext,
    workspace: WorkspaceUuid,
    name: string,
    contentType: string,
    size: number
  ): Promise<PreviewFile | undefined> {
    const mimeType = contentType.split(';')[0].trim().toLowerCase()
    const names = embeddedThumbnails[mimeType]
    if (names === undefined || this.options.embeddedThumbnails === false) {
      return undefined
    }

    return await this.embeddedLimiter.exec(() => this.readEmbeddedThumbnail(ctx, workspace, name, names, size))
  }

  private async readEmbeddedThumbnail (
    ctx: MeasureContext,
    workspace: WorkspaceUuid,
    name: string,
    names: string[],
    size: number
  ): Promise<PreviewFile | undefined> {
    try {
      // only the zip directory and the thumbnail itself are read from the storage
      const read = async (offset: number, length: number): Promise<Buffer> => {
        const stream = await this.storage.partial(ctx, { uuid: workspace } as any, name, offset, length)
        return await streamToBuffer(stream)
      }
      const entry = await ctx.with('embedded-thumbnail', {}, () =>
        readZipEntry(read, size, names, { maxSize: MAX_EMBEDDED_THUMBNAIL_SIZE })
      )
      if (entry === undefined) {
        return undefined
      }

      // decoded as a whole, so a thumbnail with a valid header but corrupted data is not used
      const dimensions = await decodeImageSize(entry.data)
      if (dimensions === undefined) {
        return undefined
      }

      const png = entry.name.toLowerCase().endsWith('.png')
      const filePath = this.tempDir.tmpFile() + (png ? '.png' : '.jpeg')
      await writeFile(filePath, entry.data)

      return { mimeType: png ? 'image/png' : 'image/jpeg', filePath, ...dimensions }
    } catch (err: any) {
      // not critical, the document will be converted instead
      ctx.warn('failed to read embedded thumbnail', { workspace, name, error: err.message })
      return undefined
    }
  }

  supports (contentType: string): boolean {
    const mimeType = contentType.split(';')[0].trim().toLowerCase()
    return extensions[mimeType] !== undefined || contentType.startsWith('text/')
  }

  async image (ctx: MeasureContext, workspace: WorkspaceUuid, name: string, contentType: string): Promise<PreviewFile> {
    // The whole pipeline runs under the limiter, so queued documents are neither downloaded nor converted
    return await this.limiter.exec(() => this.doImage(ctx, workspace, name, contentType))
  }

  private async doImage (
    ctx: MeasureContext,
    workspace: WorkspaceUuid,
    name: string,
    contentType: string
  ): Promise<PreviewFile> {
    const tmpFile = this.tempDir.tmpFile()
    const docFile = tmpFile + getFileExtension(contentType)
    let pdfFile = tmpFile + '.pdf'
    let pngFile = tmpFile + '.png'

    try {
      await ctx.with('blob-read', {}, async (ctx) => {
        const stream = await this.storage.get(ctx, { uuid: workspace } as any, name)
        await pipeline(stream, createWriteStream(docFile))
      })

      pdfFile = await ctx.with('doc-to-pdf', {}, (ctx) => {
        return docToPdf(ctx, docFile, { timeoutMs: this.options.timeoutMs, firstPageOnly: this.options.firstPageOnly })
      })

      pngFile = await ctx.with('pdf-to-png', {}, (ctx) => {
        return pdfToImage(ctx, pdfFile)
      })
    } catch (err: any) {
      // remove temporary files in case of error
      this.tempDir.rm(docFile, pdfFile, pngFile)
      throw err
    } finally {
      // remove temporary files except the png file
      this.tempDir.rm(docFile, pdfFile)
    }

    return { mimeType: 'image/png', filePath: pngFile }
  }

  async metadata (
    ctx: MeasureContext,
    workspace: WorkspaceUuid,
    name: string,
    contentType: string
  ): Promise<PreviewMetadata> {
    const { filePath: path } = await ctx.with('thumbnail', {}, (ctx) => {
      return this.image(ctx, workspace, name, contentType)
    })

    try {
      const thumbnail = await getImageMetadata(ctx, path)
      return { thumbnail }
    } catch (err: any) {
      throw new Error(`Failed to get metadata: ${err.message}`)
    } finally {
      this.tempDir.rm(path)
    }
  }
}
