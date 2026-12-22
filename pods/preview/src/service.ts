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

import { type Blob, type MeasureContext, type WorkspaceUuid, RateLimiter, withContext } from '@hcengineering/core'
import { type StorageAdapter } from '@hcengineering/server-core'

import { type Cache, withCache } from './cache'
import { BadRequestError, NotFoundError } from './error'
import { getImageMetadata } from './metadata'
import { DocProvider, ImageProvider, FallbackProvider, PdfProvider, VideoProvider } from './providers'
import { TemporaryDir } from './tempdir'
import { type PreviewFile, type PreviewMetadata, type PreviewProvider } from './types'
import { transformImage } from './utils/sharp'
import { SingleFlight } from './singleflight'
import { OctetStreamProvider } from './providers/octet'
import { type DocProviderOptions } from './providers/doc'

// Blobs under fixed keys that are replaced in place, so their cache entries are keyed by etag.
const mutableBlobNames = new Set(['logo'])

// Thumbnails up to this size (in pixels) may be made from a low resolution image embedded into the blob
const EMBEDDED_THUMBNAIL_MAX_SIZE = 256

export function isMutableBlob (name: string): boolean {
  return mutableBlobNames.has(name)
}

export interface ThumbnailParams {
  fit: 'cover' | 'contain'
  format: 'webp' | 'avif' | 'jpeg' | 'png'
  height: number | undefined
  width: number | undefined
}

/**
 * Size of the requested thumbnail that decides whether a low resolution image may be enough,
 * undefined when the original size is requested.
 */
function requestedSize (params: ThumbnailParams): number | undefined {
  const sizes = [params.width, params.height].filter((it): it is number => it !== undefined)
  if (sizes.length === 0) {
    return undefined
  }
  // `cover` has to fill both dimensions, `contain` is limited by one of them
  return params.fit === 'cover' ? Math.max(...sizes) : Math.min(...sizes)
}

/**
 * Whether the image is large enough to make the requested thumbnail without upscaling.
 * Only the requested dimensions are compared, each with the matching dimension of the image.
 */
export function isLargeEnough (image: { width?: number, height?: number }, params: ThumbnailParams): boolean {
  const { width, height } = image
  if (width === undefined || height === undefined || (params.width === undefined && params.height === undefined)) {
    return false
  }

  const fitsWidth = params.width !== undefined && width >= params.width
  const fitsHeight = params.height !== undefined && height >= params.height

  if (params.fit === 'cover') {
    // the image is cropped to fill the box, so both requested dimensions must be covered
    return (params.width === undefined || fitsWidth) && (params.height === undefined || fitsHeight)
  }
  // the image is scaled to fit into the box keeping aspect ratio, so the result is limited by one dimension
  return fitsWidth || fitsHeight
}

interface SourceImage {
  image: PreviewFile
  // made from the low resolution image embedded into the blob
  embedded: boolean
}

export interface PreviewService {
  metadata: (ctx: MeasureContext, workspace: WorkspaceUuid, name: string) => Promise<PreviewMetadata>
  thumbnail: (
    ctx: MeasureContext,
    workspace: WorkspaceUuid,
    name: string,
    params: ThumbnailParams
  ) => Promise<PreviewFile>
}

export function createPreviewService (
  storage: StorageAdapter,
  cache: Cache,
  tempDir: TemporaryDir,
  concurrency: number = 10,
  docOptions: DocProviderOptions = {}
): PreviewService {
  const imageProvider = new ImageProvider(storage, tempDir)
  const providers: PreviewProvider[] = [
    imageProvider,
    new DocProvider(storage, tempDir, docOptions),
    new PdfProvider(storage, tempDir),
    new VideoProvider(storage, tempDir),
    new OctetStreamProvider(storage, tempDir),
    new FallbackProvider(imageProvider)
  ]
  return new PreviewServiceImpl(storage, cache, tempDir, providers, concurrency)
}

class PreviewServiceImpl implements PreviewService {
  private readonly limiter: RateLimiter
  private readonly single: SingleFlight<PreviewFile>
  // Deduplicates source image generation shared by thumbnails of different sizes/formats
  private readonly imageSingle: SingleFlight<PreviewFile>
  private readonly embeddedSingle: SingleFlight<PreviewFile | undefined>

  constructor (
    private readonly storage: StorageAdapter,
    private readonly cache: Cache,
    private readonly tempDir: TemporaryDir,
    private readonly providers: PreviewProvider[],
    concurrency: number = 10
  ) {
    this.single = new SingleFlight<PreviewFile>()
    this.imageSingle = new SingleFlight<PreviewFile>()
    this.embeddedSingle = new SingleFlight<PreviewFile | undefined>()
    this.limiter = new RateLimiter(concurrency)
  }

  @withContext('metadata')
  async metadata (ctx: MeasureContext, workspace: WorkspaceUuid, name: string): Promise<PreviewMetadata> {
    const stat = await this.statBlob(ctx, workspace, name)
    const provider = this.findProvider(ctx, stat.contentType)

    if (this.isTooLarge(provider, stat)) {
      return await this.embeddedMetadata(ctx, provider, workspace, name, stat)
    }

    return await ctx.with(
      'metadata',
      { contentType: stat.contentType },
      (ctx) => {
        return provider.metadata(ctx, workspace, name, stat.contentType)
      },
      { workspace }
    )
  }

  /**
   * Metadata of a blob that is too large to convert. Clients request a thumbnail only when there is
   * thumbnail metadata, so it describes the embedded image when the blob has one. Otherwise it is empty,
   * and clients show the blob as a regular file.
   */
  private async embeddedMetadata (
    ctx: MeasureContext,
    provider: PreviewProvider,
    workspace: WorkspaceUuid,
    name: string,
    stat: Blob
  ): Promise<PreviewMetadata> {
    const version = isMutableBlob(name) ? stat.etag : undefined
    const embedded = await this.embeddedImage(
      ctx,
      provider,
      workspace,
      name,
      stat,
      this.embeddedKey(workspace, name, version)
    )
    if (embedded === undefined) {
      return {}
    }

    try {
      const thumbnail = await getImageMetadata(ctx, embedded.filePath)
      // the size known for the embedded image takes auto orientation into account, as thumbnails do
      return {
        thumbnail: {
          ...thumbnail,
          width: embedded.width ?? thumbnail.width,
          height: embedded.height ?? thumbnail.height
        }
      }
    } catch (err: any) {
      ctx.warn('failed to get metadata of embedded image', { workspace, name, error: err.message })
      return {}
    }
  }

  async thumbnail (
    ctx: MeasureContext,
    workspace: WorkspaceUuid,
    name: string,
    params: ThumbnailParams
  ): Promise<PreviewFile> {
    // Mutable blobs key their cache by etag; others skip the extra stat.
    const knownStat = isMutableBlob(name) ? await this.statBlob(ctx, workspace, name) : undefined
    const version = knownStat?.etag
    const keys = {
      image: this.imageKey(workspace, name, version),
      embedded: this.embeddedKey(workspace, name, version)
    }
    const thumbKey = this.thumbnailKey(workspace, name, params, version)

    return await this.single.execute(thumbKey, () => {
      return withCache(ctx, this.cache, thumbKey, async () => {
        const stat = knownStat ?? (await this.statBlob(ctx, workspace, name))
        const provider = this.findProvider(ctx, stat.contentType)

        const source = await this.sourceImage(ctx, provider, workspace, name, stat, keys, params)
        if (source === undefined) {
          // too large to convert and no embedded thumbnail, so clients show the blob as a regular file
          throw new NotFoundError()
        }

        try {
          return await this.transform(ctx, source.image, params)
        } catch (err: any) {
          if (!source.embedded) {
            throw err
          }

          // The embedded image has been decoded once, but still cannot be processed.
          // It must not be used again, and the document itself may still be fine.
          ctx.warn('failed to make thumbnail from embedded image', { workspace, name, error: err.message })
          this.cache.delete(keys.embedded)
          if (this.isTooLarge(provider, stat)) {
            throw new NotFoundError()
          }

          const image = await this.fullImage(ctx, provider, workspace, name, stat, keys.image)
          return await this.transform(ctx, image, params)
        }
      })
    })
  }

  private async transform (ctx: MeasureContext, image: PreviewFile, params: ThumbnailParams): Promise<PreviewFile> {
    const thumbPath = this.tempDir.tmpFile()
    try {
      const { contentType } = await ctx.with('transformImage', { format: params.format }, () =>
        transformImage(image.filePath, thumbPath, params)
      )
      return { filePath: thumbPath, mimeType: contentType }
    } catch (err: any) {
      this.tempDir.rm(thumbPath)
      throw err
    }
  }

  /**
   * Returns the image thumbnails are made from: either the full size image generated by the provider,
   * or a low resolution one embedded into the blob when it is enough for the requested size.
   */
  private async sourceImage (
    ctx: MeasureContext,
    provider: PreviewProvider,
    workspace: WorkspaceUuid,
    name: string,
    stat: Blob,
    keys: { image: string, embedded: string },
    params: ThumbnailParams
  ): Promise<SourceImage | undefined> {
    const tooLarge = this.isTooLarge(provider, stat)
    const size = requestedSize(params)

    // The full size image is preferred when it has been already generated
    const wantEmbedded = tooLarge || (size !== undefined && size <= EMBEDDED_THUMBNAIL_MAX_SIZE)
    if (wantEmbedded && provider.embeddedThumbnail !== undefined && this.cache.get(keys.image) === undefined) {
      const embedded = await this.embeddedImage(ctx, provider, workspace, name, stat, keys.embedded)

      // Must not be upscaled, unless there is nothing better
      if (embedded !== undefined && (tooLarge || isLargeEnough(embedded, params))) {
        return { image: embedded, embedded: true }
      }
    }

    if (tooLarge) {
      ctx.warn('blob is too large to generate preview', { workspace, name, size: stat.size })
      return undefined
    }

    return { image: await this.fullImage(ctx, provider, workspace, name, stat, keys.image), embedded: false }
  }

  private async embeddedImage (
    ctx: MeasureContext,
    provider: PreviewProvider,
    workspace: WorkspaceUuid,
    name: string,
    stat: Blob,
    embeddedKey: string
  ): Promise<PreviewFile | undefined> {
    return await this.embeddedSingle.execute(embeddedKey, () => {
      return withCache(ctx, this.cache, embeddedKey, () => {
        return ctx.with(
          'embedded-thumbnail',
          { contentType: stat.contentType },
          async (ctx) => await provider.embeddedThumbnail?.(ctx, workspace, name, stat.contentType, stat.size),
          { workspace }
        )
      })
    })
  }

  private async fullImage (
    ctx: MeasureContext,
    provider: PreviewProvider,
    workspace: WorkspaceUuid,
    name: string,
    stat: Blob,
    imageKey: string
  ): Promise<PreviewFile> {
    return await this.imageSingle.execute(imageKey, () => {
      return withCache(ctx, this.cache, imageKey, () => {
        return ctx.with(
          'thumbnail',
          { contentType: stat.contentType },
          (ctx) => {
            const generate = (): Promise<PreviewFile> => provider.image(ctx, workspace, name, stat.contentType)
            // self-limited providers must not occupy shared slots while waiting in their own queue
            return provider.selfLimited === true ? generate() : this.limiter.exec(generate)
          },
          { workspace }
        )
      })
    })
  }

  private isTooLarge (provider: PreviewProvider, stat: Blob): boolean {
    return provider.maxBlobSize !== undefined && stat.size > provider.maxBlobSize
  }

  @withContext('stat-blob')
  async statBlob (ctx: MeasureContext, workspace: WorkspaceUuid, name: string): Promise<Blob> {
    const wsId = { uuid: workspace } as any

    const stat = await this.storage.stat(ctx, wsId, name)
    if (stat !== undefined) {
      return stat
    }

    throw new NotFoundError()
  }

  findProvider (ctx: MeasureContext, contentType: string): PreviewProvider {
    const provider = this.providers.find((it) => it.supports(contentType))
    if (provider != null) {
      return provider
    }

    throw new BadRequestError(`Unsupported content type: ${contentType}`)
  }

  // No suffix for ordinary blobs keeps existing cache keys valid; sanitized for file paths.
  private versionSuffix (version: string | undefined): string {
    return version === undefined ? '' : `-${version.replace(/[^a-zA-Z0-9]/g, '')}`
  }

  private imageKey (workspaceId: string, name: string, version?: string): string {
    return `image/${workspaceId}/${name}${this.versionSuffix(version)}`
  }

  // A separate prefix, so it cannot collide with the image key of another blob
  private embeddedKey (workspaceId: string, name: string, version?: string): string {
    return `embedded/${workspaceId}/${name}${this.versionSuffix(version)}`
  }

  private thumbnailKey (workspaceId: string, name: string, params: ThumbnailParams, version?: string): string {
    return `thumbnail/${workspaceId}/${name}-${params.width}-${params.height}-${params.format}${this.versionSuffix(
      version
    )}`
  }
}
