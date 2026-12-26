// SPDX-License-Identifier: EPL-2.0

const FREE = 0xffffffff
const END = 0xfffffffe
const MINI_CUTOFF = 4096
const MINI_SECTOR_SIZE = 64
// Every recipient and attachment adds about ten entries, so large distribution lists need thousands.
const MAX_ENTRIES = 65_536
const MAX_STORAGE_DEPTH = 8
const MAX_STEPS = 1_200_000
const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]

interface DirectoryEntry {
  type: number
  name: string
  left: number
  right: number
  child: number
  start: number
  length: number
  chain: number[]
  children: Map<string, DirectoryEntry>
}

interface CompoundStorage {
  read: (name: string, maxBytes: number) => Uint8Array<ArrayBuffer> | undefined
  size: (name: string) => number | undefined
  storages: () => Array<[string, CompoundStorage]>
}

/** Some writers omit the unused end of the last sector. */
function padToSector (data: Uint8Array): Uint8Array {
  const sectorSize = data[30] === 12 ? 4096 : 512
  const length = Math.ceil(data.length / sectorSize) * sectorSize
  if (length === data.length) return data
  const padded = new Uint8Array(length)
  padded.set(data)
  return padded
}

function invalid (): never {
  throw new Error('Unsupported Outlook container')
}

/**
 * Validates every chain and directory link it follows before exposing bounded root streams.
 * Storage and sector walks have independent visited sets and share a step budget.
 * Allocations that no stream refers to are ignored, because real writers leave them behind.
 */
export function openCompoundFile (data: Uint8Array): CompoundStorage {
  if (data.byteLength < 512) invalid()
  if (!SIGNATURE.every((byte, i) => byte === data[i])) invalid()
  const input = padToSector(data)
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength)
  const u16 = (offset: number): number => view.getUint16(offset, true)
  const u32 = (offset: number): number => view.getUint32(offset, true)
  const major = u16(26)
  const shift = u16(30)
  if (!((major === 3 && shift === 9) || (major === 4 && shift === 12))) invalid()
  const sectorSize = 2 ** shift
  if (u16(28) !== 0xfffe || u16(32) !== 6 || u32(56) !== MINI_CUTOFF || (major === 3 && u32(40) !== 0)) invalid()
  if (input.subarray(8, 24).some((byte) => byte !== 0) || input.subarray(34, 40).some((byte) => byte !== 0)) invalid()
  if (input.subarray(512, sectorSize).some((byte) => byte !== 0)) invalid()

  let steps = 0
  const tick = (): void => {
    if (++steps > MAX_STEPS) invalid()
  }
  const sectorCount = input.length / sectorSize - 1
  const fatEntriesPerSector = sectorSize / 4
  const used = new Uint8Array(sectorCount)
  const sectorOffset = (id: number): number => {
    if (id >= sectorCount) invalid()
    return (id + 1) * sectorSize
  }
  const claim = (id: number): void => {
    sectorOffset(id)
    if (used[id] !== 0) invalid()
    used[id] = 1
  }

  const fatCount = u32(44)
  const difatCount = u32(72)
  if (
    fatCount === 0 ||
    fatCount > sectorCount ||
    difatCount > sectorCount ||
    fatCount * fatEntriesPerSector < sectorCount
  ) {
    invalid()
  }
  const fat: number[] = []
  const difat = new Set<number>()
  const addFat = (id: number): void => {
    tick()
    if (id === FREE) return
    if (fat.length === fatCount) invalid()
    claim(id)
    fat.push(id)
  }
  for (let i = 0; i < 109; i++) addFat(u32(76 + i * 4))
  let difatId = u32(68)
  for (let i = 0; i < difatCount; i++) {
    tick()
    if (difat.has(difatId)) invalid()
    claim(difatId)
    difat.add(difatId)
    const start = sectorOffset(difatId)
    for (let j = 0; j < fatEntriesPerSector - 1; j++) addFat(u32(start + j * 4))
    difatId = u32(start + sectorSize - 4)
  }
  if (difatId !== END || fat.length !== fatCount) invalid()
  const fatNext = (id: number): number => {
    sectorOffset(id)
    return u32(sectorOffset(fat[Math.floor(id / fatEntriesPerSector)]) + (id % fatEntriesPerSector) * 4)
  }

  function readChain (start: number, cap: number, expected?: number): number[] {
    const ids: number[] = []
    const seen = new Set<number>()
    for (let id = start; id !== END; id = fatNext(id)) {
      tick()
      if (ids.length >= cap || seen.has(id)) invalid()
      seen.add(id)
      claim(id)
      ids.push(id)
    }
    if (expected !== undefined && ids.length !== expected) invalid()
    return ids
  }

  const directory = readChain(u32(48), Math.ceil((MAX_ENTRIES * 128) / sectorSize), major === 4 ? u32(40) : undefined)
  const entries: Array<DirectoryEntry | undefined> = []
  for (const id of directory) {
    const start = sectorOffset(id)
    for (let offset = start; offset < start + sectorSize; offset += 128) {
      tick()
      const type = input[offset + 66]
      if (type === 0) {
        entries.push(undefined)
        continue
      }
      if (type !== 1 && type !== 2 && type !== 5) invalid()
      const nameLength = u16(offset + 64)
      if (nameLength < 2 || nameLength > 64 || nameLength % 2 !== 0 || u16(offset + nameLength - 2) !== 0) invalid()
      let name = ''
      for (let i = 0; i < nameLength - 2; i += 2) {
        const code = u16(offset + i)
        if (code === 0 || code === 47 || code === 92) invalid()
        name += String.fromCharCode(code)
      }
      const length = type === 1 ? 0 : u32(offset + 120)
      // Version 3 writers may leave garbage in the upper half of the size, see MS-CFB 2.6.1.
      if ((major === 4 && u32(offset + 124) !== 0) || length > input.length) invalid()
      const child = u32(offset + 76)
      if (type === 2 && child !== FREE) invalid()
      entries.push({
        type,
        name: name.toUpperCase(),
        left: u32(offset + 68),
        right: u32(offset + 72),
        child,
        start: u32(offset + 116),
        length,
        chain: [],
        children: new Map()
      })
    }
  }
  const root = entries[0]
  if (root?.type !== 5 || root.left !== FREE || root.right !== FREE) invalid()
  const seen = new Set([0])
  const pending = [{ id: root.child, children: root.children, depth: 1 }]
  while (pending.length > 0) {
    tick()
    const item = pending.pop()
    if (item === undefined || item.id === FREE) continue
    const { id, children, depth } = item
    if (seen.has(id)) invalid()
    seen.add(id)
    const entry = entries[id]
    if (entry === undefined || entry.type === 5 || children.has(entry.name)) invalid()
    children.set(entry.name, entry)
    pending.push({ id: entry.left, children, depth }, { id: entry.right, children, depth })
    if (entry.type === 1) {
      if (depth > MAX_STORAGE_DEPTH) invalid()
      pending.push({ id: entry.child, children: entry.children, depth: depth + 1 })
    }
  }

  const miniFatCount = u32(64)
  if (miniFatCount > sectorCount) invalid()
  const miniFat = readChain(u32(60), miniFatCount, miniFatCount)
  const rootCount = Math.ceil(root.length / sectorSize)
  const rootChain = readChain(root.start, rootCount, rootCount)
  const miniCount = Math.ceil(root.length / MINI_SECTOR_SIZE)
  const miniCapacity = miniFat.length * fatEntriesPerSector
  if (miniCount > miniCapacity) invalid()
  const miniUsed = new Uint8Array(miniCount)
  const miniNext = (id: number): number =>
    u32(sectorOffset(miniFat[Math.floor(id / fatEntriesPerSector)]) + (id % fatEntriesPerSector) * 4)
  for (const id of seen) {
    const entry = entries[id]
    if (entry?.type !== 2 || entry.length === 0) continue
    tick()
    if (entry.length >= MINI_CUTOFF) {
      const count = Math.ceil(entry.length / sectorSize)
      entry.chain = readChain(entry.start, count, count)
      continue
    }
    const count = Math.ceil(entry.length / MINI_SECTOR_SIZE)
    const miniSeen = new Set<number>()
    for (let id = entry.start; id !== END; id = miniNext(id)) {
      tick()
      if (miniSeen.has(id) || entry.chain.length >= count || (id + 1) * MINI_SECTOR_SIZE > root.length) invalid()
      miniSeen.add(id)
      if (miniUsed[id] !== 0) invalid()
      miniUsed[id] = 1
      entry.chain.push(id)
    }
    if (entry.chain.length !== count) invalid()
  }

  function readStream (entry: DirectoryEntry | undefined, maxBytes: number): Uint8Array<ArrayBuffer> | undefined {
    if (entry?.type !== 2) return
    if (entry.length > maxBytes) invalid()
    const regular = entry.length >= MINI_CUTOFF
    const blockSize = regular ? sectorSize : MINI_SECTOR_SIZE
    const result = new Uint8Array(entry.length)
    for (const [i, id] of entry.chain.entries()) {
      tick()
      const miniOffset = id * MINI_SECTOR_SIZE
      const offset = regular
        ? sectorOffset(id)
        : sectorOffset(rootChain[Math.floor(miniOffset / sectorSize)]) + (miniOffset % sectorSize)
      const target = i * blockSize
      result.set(input.subarray(offset, offset + Math.min(blockSize, entry.length - target)), target)
    }
    return result
  }

  function storage (children: Map<string, DirectoryEntry>): CompoundStorage {
    return {
      read: (name, maxBytes) => readStream(children.get(name), maxBytes),
      size: (name) => {
        const stream = children.get(name)
        return stream?.type === 2 ? stream.length : undefined
      },
      storages: () => {
        const result: Array<[string, CompoundStorage]> = []
        for (const [name, entry] of children) {
          if (entry.type === 1) result.push([name, storage(entry.children)])
        }
        return result
      }
    }
  }

  return storage(root.children)
}
