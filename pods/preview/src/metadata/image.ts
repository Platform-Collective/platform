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

import { type MeasureContext } from '@hcengineering/core'
import sharp from 'sharp'

import { makeBlurhash } from '../utils'

export interface ImageMetadata {
  width?: number
  height?: number
  density?: number
  blurhash: string
}

// Images with more pixels are not decoded, so a small compressed file cannot take a lot of memory
const MAX_DECODED_PIXELS = 4096 * 4096

/**
 * Decodes the whole image and returns its size after auto orientation.
 *
 * Unlike reading metadata, which only parses the header, this fails for images
 * with corrupted or truncated pixel data, so the image can be processed further.
 */
export async function decodeImageSize (image: Buffer | string): Promise<{ width: number, height: number } | undefined> {
  const pipeline = sharp(image, { failOn: 'warning', limitInputPixels: MAX_DECODED_PIXELS })
  try {
    const { info } = await pipeline.rotate().raw().toBuffer({ resolveWithObject: true })
    return info.width > 0 && info.height > 0 ? { width: info.width, height: info.height } : undefined
  } catch {
    return undefined
  } finally {
    pipeline.destroy()
  }
}

export async function getImageMetadata (ctx: MeasureContext, image: Buffer | string): Promise<ImageMetadata> {
  const pipeline = sharp(image)

  try {
    const metadata = await ctx.with('metadata', {}, () => pipeline.metadata())
    const blurhash = await ctx.with('blurhash', {}, () => makeBlurhash(pipeline))

    return {
      density: metadata.density,
      width: metadata.width,
      height: metadata.height,
      blurhash
    }
  } finally {
    pipeline.destroy()
  }
}
