//
// Copyright © 2024 Hardcore Engineering Inc.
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

import extract from 'png-chunks-extract'

export function imageSizeToRatio (width: number, pixelRatio: number): number {
  // consider pixel ratio < 2 as non retina and display them in original size
  return pixelRatio < 2 ? width : Math.round(width / pixelRatio)
}

export async function getImageSize (file: Blob): Promise<{ width: number, height: number, pixelRatio: number }> {
  const size = isPng(file) ? await getPngImageSize(file) : undefined

  const promise = new Promise<{ width: number, height: number, pixelRatio: number }>((resolve, reject) => {
    const img = new Image()

    const src = URL.createObjectURL(file)

    img.onload = () => {
      URL.revokeObjectURL(src)
      resolve({
        width: size?.width ?? img.naturalWidth,
        height: size?.height ?? img.naturalHeight,
        pixelRatio: size?.pixelRatio ?? 1
      })
    }

    img.onerror = () => {
      URL.revokeObjectURL(src)
      reject(new Error(`Unable to decode image (${file.type || 'unknown type'}, ${file.size} bytes)`))
    }
    img.src = src
  })

  return await promise
}

/** Image dimensions are optional metadata and must not prevent attachment insertion. @public */
export async function getImageWidth (file: Blob): Promise<number | undefined> {
  try {
    const size = await getImageSize(file)
    return imageSizeToRatio(size.width, size.pixelRatio)
  } catch (err) {
    console.warn('Unable to determine image dimensions', err)
    return undefined
  }
}

const INLINE_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/png',
  'image/x-png',
  'image/apng',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/svg+xml',
  'image/bmp',
  'image/x-ms-bmp',
  'image/x-icon',
  'image/vnd.microsoft.icon'
])

/**
 * Whether browsers render this MIME type in an img element. Other image types (HEIC, TIFF, ...) must stay
 * ordinary attachments, otherwise the sent message shows only a broken placeholder. @public
 */
export function isInlineImageType (type: string): boolean {
  return INLINE_IMAGE_TYPES.has(type.split(';')[0].trim().toLowerCase())
}

function isPng (file: Blob): boolean {
  return file.type === 'image/png'
}

async function getPngImageSize (file: Blob): Promise<{ width: number, height: number, pixelRatio: number } | undefined> {
  if (!isPng(file)) {
    return undefined
  }

  try {
    const buffer = await file.arrayBuffer()
    const chunks = extract(new Uint8Array(buffer))

    const pHYsChunk = chunks.find((chunk) => chunk.name === 'pHYs')
    const iHDRChunk = chunks.find((chunk) => chunk.name === 'IHDR')

    if (pHYsChunk === undefined || iHDRChunk === undefined) {
      return undefined
    }

    // See http://www.libpng.org/pub/png/spec/1.2/PNG-Chunks.html
    // Section 4.1.1. IHDR Image header
    // Section 4.2.4.2. pHYs Physical pixel dimensions
    const idhrData = parseIHDR(new DataView(iHDRChunk.data.buffer))
    const physData = parsePhys(new DataView(pHYsChunk.data.buffer))

    // Assuming pixels are square
    // http://www.libpng.org/pub/png/spec/1.2/PNG-Decoders.html#D.Pixel-dimensions
    const pixelRatio = Math.round(physData.ppux * 0.0254) / 72
    return {
      width: idhrData.width,
      height: idhrData.height,
      pixelRatio
    }
  } catch (err) {
    console.error(err)
    return undefined
  }
}

// See http://www.libpng.org/pub/png/spec/1.2/PNG-Chunks.html
// Section 4.1.1. IHDR Image header
function parseIHDR (view: DataView): { width: number, height: number } {
  return {
    width: view.getUint32(0),
    height: view.getUint32(4)
  }
}

// See http://www.libpng.org/pub/png/spec/1.2/PNG-Chunks.html
// Section 4.2.4.2. pHYs Physical pixel dimensions
function parsePhys (view: DataView): { ppux: number, ppuy: number, unit: number } {
  return {
    ppux: view.getUint32(0),
    ppuy: view.getUint32(4),
    unit: view.getUint8(4)
  }
}
