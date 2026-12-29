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
import sharp from 'sharp'

import { decodeImageSize } from '../metadata'

async function makeImage (format: 'png' | 'jpeg', width = 256, height = 181): Promise<Buffer> {
  // noise, so the pixel data is not trivially compressed
  const pixels = Buffer.alloc(width * height * 3)
  for (let i = 0; i < pixels.length; i++) {
    pixels[i] = (i * 7919) % 251
  }
  return await sharp(pixels, { raw: { width, height, channels: 3 } })
    .toFormat(format)
    .toBuffer()
}

// Overwrites pixel data in the middle of the image with invalid markers, keeping the header intact
function corrupt (image: Buffer): Buffer {
  const result = Buffer.from(image)
  const start = Math.floor(result.length / 2)
  for (let i = start; i < start + 256; i += 2) {
    result[i] = 0xff
    result[i + 1] = 0x01
  }
  return result
}

describe('decodeImageSize', () => {
  it.each(['png', 'jpeg'] as const)('should return size of %s image', async (format) => {
    await expect(decodeImageSize(await makeImage(format))).resolves.toEqual({ width: 256, height: 181 })
  })

  it.each(['png', 'jpeg'] as const)('should reject %s image with corrupted pixel data', async (format) => {
    const image = corrupt(await makeImage(format))
    // the header is still readable
    await expect(sharp(image).metadata()).resolves.toMatchObject({ width: 256, height: 181 })

    await expect(decodeImageSize(image)).resolves.toBeUndefined()
  })

  it.each(['png', 'jpeg'] as const)('should reject truncated %s image', async (format) => {
    const image = await makeImage(format)
    const truncated = image.subarray(0, Math.floor(image.length / 2))
    await expect(sharp(truncated).metadata()).resolves.toMatchObject({ width: 256, height: 181 })

    await expect(decodeImageSize(truncated)).resolves.toBeUndefined()
  })

  it('should reject not an image', async () => {
    await expect(decodeImageSize(Buffer.from('not an image'))).resolves.toBeUndefined()
  })

  it('should reject image with too many pixels', async () => {
    const image = await sharp({ create: { width: 5000, height: 5000, channels: 3, background: '#fff' } })
      .png()
      .toBuffer()

    await expect(decodeImageSize(image)).resolves.toBeUndefined()
  })
})
