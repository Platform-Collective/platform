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
import { readZipEntry, type ZipReader } from '../utils/zip'
import { makeZip } from './zip-helper'

function reader (zip: Buffer): { read: ZipReader, reads: Array<{ offset: number, length: number }> } {
  const reads: Array<{ offset: number, length: number }> = []
  const read: ZipReader = async (offset, length) => {
    reads.push({ offset, length })
    return zip.subarray(offset, offset + length)
  }
  return { read, reads }
}

describe('readZipEntry', () => {
  const thumbnail = Buffer.from('thumbnail '.repeat(100))
  const content = Buffer.alloc(1024 * 1024, 'document content ')

  const zip = makeZip([
    { name: '[Content_Types].xml', data: Buffer.from('<Types/>') },
    { name: 'xl/worksheets/sheet1.xml', data: content, stored: true },
    { name: 'docProps/thumbnail.jpeg', data: thumbnail },
    { name: 'docProps/app.xml', data: Buffer.from('<Properties/>') }
  ])

  it('should read deflated entry', async () => {
    const { read } = reader(zip)

    const entry = await readZipEntry(read, zip.length, ['docProps/thumbnail.jpeg'])

    expect(entry?.name).toBe('docProps/thumbnail.jpeg')
    expect(entry?.data.equals(thumbnail)).toBe(true)
  })

  it('should read stored entry', async () => {
    const { read } = reader(zip)

    const entry = await readZipEntry(read, zip.length, ['xl/worksheets/sheet1.xml'])

    expect(entry?.data.equals(content)).toBe(true)
  })

  it('should not read the whole archive', async () => {
    const { read, reads } = reader(zip)

    await readZipEntry(read, zip.length, ['docProps/thumbnail.jpeg'])

    const total = reads.reduce((sum, it) => sum + it.length, 0)
    expect(total).toBeLessThan(zip.length / 4)
  })

  it('should return the first existing entry in the order of names', async () => {
    const { read } = reader(zip)

    const entry = await readZipEntry(read, zip.length, [
      'Thumbnails/thumbnail.png',
      'docProps/app.xml',
      'docProps/thumbnail.jpeg'
    ])

    expect(entry?.name).toBe('docProps/app.xml')
  })

  it('should match names case-insensitively', async () => {
    const { read } = reader(zip)

    const entry = await readZipEntry(read, zip.length, ['DOCPROPS/Thumbnail.JPEG'])

    expect(entry?.name).toBe('docProps/thumbnail.jpeg')
  })

  it('should return undefined when there is no such entry', async () => {
    const { read } = reader(zip)

    await expect(readZipEntry(read, zip.length, ['Thumbnails/thumbnail.png'])).resolves.toBeUndefined()
  })

  it('should read archive with a comment', async () => {
    const commented = makeZip([{ name: 'docProps/thumbnail.jpeg', data: thumbnail }], 'comment '.repeat(50))
    const { read } = reader(commented)

    const entry = await readZipEntry(read, commented.length, ['docProps/thumbnail.jpeg'])

    expect(entry?.data.equals(thumbnail)).toBe(true)
  })

  it('should not take end of central directory signature in the comment for the record', async () => {
    // a forged record pointing to the beginning of the archive, where there is no central directory
    const forged = Buffer.alloc(22)
    forged.writeUInt32LE(0x06054b50, 0)
    forged.writeUInt16LE(1, 8)
    forged.writeUInt16LE(1, 10)
    forged.writeUInt32LE(46, 12)
    forged.writeUInt32LE(0, 16)
    const comment = 'before ' + String.fromCharCode(...forged) + ' and some more text after the record'
    const commented = makeZip([{ name: 'docProps/thumbnail.jpeg', data: thumbnail }], comment)
    const { read } = reader(commented)

    const entry = await readZipEntry(read, commented.length, ['docProps/thumbnail.jpeg'])

    expect(entry?.data.equals(thumbnail)).toBe(true)
  })

  it('should read archive with data appended after it', async () => {
    const appended = Buffer.concat([makeZip([{ name: 'docProps/thumbnail.jpeg', data: thumbnail }]), Buffer.alloc(64)])
    const { read } = reader(appended)

    const entry = await readZipEntry(read, appended.length, ['docProps/thumbnail.jpeg'])

    expect(entry?.data.equals(thumbnail)).toBe(true)
  })

  it('should ignore entries larger than allowed', async () => {
    const { read } = reader(zip)

    await expect(
      readZipEntry(read, zip.length, ['xl/worksheets/sheet1.xml'], { maxSize: 1024 })
    ).resolves.toBeUndefined()
  })

  it('should not inflate more than allowed when sizes in the directory are forged', async () => {
    const bomb = makeZip([{ name: 'docProps/thumbnail.jpeg', data: Buffer.alloc(1024 * 1024) }])
    // uncompressed size in the central directory claims the entry is small
    const directory = bomb.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
    bomb.writeUInt32LE(100, directory + 24)
    const { read } = reader(bomb)

    await expect(
      readZipEntry(read, bomb.length, ['docProps/thumbnail.jpeg'], { maxSize: 64 * 1024 })
    ).resolves.toBeUndefined()
  })

  it('should ignore encrypted entries', async () => {
    const encrypted = makeZip([{ name: 'docProps/thumbnail.jpeg', data: thumbnail, encrypted: true }])
    const { read } = reader(encrypted)

    await expect(readZipEntry(read, encrypted.length, ['docProps/thumbnail.jpeg'])).resolves.toBeUndefined()
  })

  it.each([
    ['empty file', Buffer.alloc(0)],
    ['not a zip archive', Buffer.from('%PDF-1.7 '.repeat(100))],
    ['truncated archive', zip.subarray(0, zip.length - 30)]
  ])('should return undefined for %s', async (_name, data) => {
    const { read } = reader(data)

    await expect(readZipEntry(read, data.length, ['docProps/thumbnail.jpeg'])).resolves.toBeUndefined()
  })

  it('should return undefined when entry data is corrupted', async () => {
    const corrupted = Buffer.from(makeZip([{ name: 'docProps/thumbnail.jpeg', data: thumbnail }]))
    corrupted.fill(0xff, 60, 80)
    const { read } = reader(corrupted)

    await expect(readZipEntry(read, corrupted.length, ['docProps/thumbnail.jpeg'])).resolves.toBeUndefined()
  })
})
