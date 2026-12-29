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
import { inflateRawSync } from 'zlib'

const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50

const EOCD_SIZE = 22
const MAX_COMMENT_SIZE = 0xffff
const CENTRAL_HEADER_SIZE = 46
const LOCAL_HEADER_SIZE = 30

const MAX_CENTRAL_DIRECTORY_SIZE = 4 * 1024 * 1024

/**
 * Reads `length` bytes starting from `offset`, may return less at the end of the file
 */
export type ZipReader = (offset: number, length: number) => Promise<Buffer>

export interface ZipEntryOptions {
  // Maximum size of the entry, both compressed and uncompressed, larger entries are ignored
  maxSize?: number
}

interface CentralEntry {
  name: string
  flags: number
  method: number
  compressedSize: number
  uncompressedSize: number
  localOffset: number
}

/**
 * Extracts a single entry from a zip archive using random access reads only,
 * so the archive does not have to be downloaded as a whole.
 *
 * Returns content of the first entry found from `names` (compared case-insensitively),
 * or undefined when there is no such entry or the archive cannot be processed.
 */
export async function readZipEntry (
  read: ZipReader,
  size: number,
  names: string[],
  options: ZipEntryOptions = {}
): Promise<{ name: string, data: Buffer } | undefined> {
  const maxSize = options.maxSize ?? 8 * 1024 * 1024

  const entries = await readCentralDirectory(read, size)
  if (entries === undefined) {
    return undefined
  }

  for (const name of names) {
    const entry = entries.find((it) => it.name.toLowerCase() === name.toLowerCase())
    if (entry === undefined) {
      continue
    }

    const encrypted = (entry.flags & 0x1) !== 0
    if (encrypted || entry.compressedSize > maxSize || entry.uncompressedSize > maxSize) {
      continue
    }

    const data = await readEntry(read, entry, maxSize)
    if (data !== undefined) {
      return { name: entry.name, data }
    }
  }

  return undefined
}

async function readCentralDirectory (read: ZipReader, size: number): Promise<CentralEntry[] | undefined> {
  if (size < EOCD_SIZE) {
    return undefined
  }

  const tailSize = Math.min(size, EOCD_SIZE + MAX_COMMENT_SIZE)
  const tailOffset = size - tailSize
  const tail = await read(tailOffset, tailSize)

  const eocd = findEndOfCentralDirectory(tail)
  if (eocd === undefined) {
    return undefined
  }

  const count = tail.readUInt16LE(eocd + 10)
  const directorySize = tail.readUInt32LE(eocd + 12)
  const directoryOffset = tail.readUInt32LE(eocd + 16)

  // zip64 archives are not supported
  if (count === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    return undefined
  }
  if (directorySize > MAX_CENTRAL_DIRECTORY_SIZE || directoryOffset + directorySize > size) {
    return undefined
  }

  const directory =
    directoryOffset >= tailOffset
      ? tail.subarray(directoryOffset - tailOffset, directoryOffset - tailOffset + directorySize)
      : await read(directoryOffset, directorySize)

  const entries: CentralEntry[] = []
  let pos = 0
  while (pos + CENTRAL_HEADER_SIZE <= directory.length) {
    if (directory.readUInt32LE(pos) !== CENTRAL_SIGNATURE) {
      break
    }
    const nameLength = directory.readUInt16LE(pos + 28)
    const extraLength = directory.readUInt16LE(pos + 30)
    const commentLength = directory.readUInt16LE(pos + 32)

    entries.push({
      flags: directory.readUInt16LE(pos + 8),
      method: directory.readUInt16LE(pos + 10),
      compressedSize: directory.readUInt32LE(pos + 20),
      uncompressedSize: directory.readUInt32LE(pos + 24),
      localOffset: directory.readUInt32LE(pos + 42),
      name: directory.toString('utf8', pos + CENTRAL_HEADER_SIZE, pos + CENTRAL_HEADER_SIZE + nameLength)
    })

    pos += CENTRAL_HEADER_SIZE + nameLength + extraLength + commentLength
  }

  return entries
}

/**
 * Finds the end of central directory record in the tail of the archive.
 *
 * The archive comment may contain the record signature itself, so the record is the one
 * whose comment ends exactly at the end of the archive. When there is no such record
 * (some tools append data after the archive), the last signature found is used.
 */
function findEndOfCentralDirectory (tail: Buffer): number | undefined {
  let fallback: number | undefined
  for (let i = tail.length - EOCD_SIZE; i >= 0; i--) {
    if (tail.readUInt32LE(i) !== EOCD_SIGNATURE) {
      continue
    }
    const commentLength = tail.readUInt16LE(i + 20)
    if (i + EOCD_SIZE + commentLength === tail.length) {
      return i
    }
    fallback ??= i
  }
  return fallback
}

async function readEntry (read: ZipReader, entry: CentralEntry, maxSize: number): Promise<Buffer | undefined> {
  const header = await read(entry.localOffset, LOCAL_HEADER_SIZE)
  if (header.length < LOCAL_HEADER_SIZE || header.readUInt32LE(0) !== LOCAL_SIGNATURE) {
    return undefined
  }

  // name and extra field lengths in the local header may differ from the central directory
  const dataOffset = entry.localOffset + LOCAL_HEADER_SIZE + header.readUInt16LE(26) + header.readUInt16LE(28)
  const compressed = entry.compressedSize > 0 ? await read(dataOffset, entry.compressedSize) : Buffer.alloc(0)
  if (compressed.length !== entry.compressedSize) {
    return undefined
  }

  try {
    if (entry.method === 0) {
      return compressed
    }
    if (entry.method === 8) {
      return inflateRawSync(compressed, { maxOutputLength: maxSize })
    }
  } catch {
    // corrupted or too large entry
  }

  return undefined
}
