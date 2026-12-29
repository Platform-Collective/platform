// SPDX-License-Identifier: EPL-2.0

import { burn, type Entry } from '@kenjiuno/msgreader/lib/Burner'
import { TypeEnum } from '@kenjiuno/msgreader/lib/Reader'

interface OutlookFixture {
  fields?: Record<string, string | Buffer | number>
  recipients?: Array<Record<string, string | number>>
  attachments?: Array<Record<string, string | Buffer | number>>
  rootTable?: 'missing' | 'short' | 'trailing' | 'duplicate'
}

export function outlookFixture ({
  fields = {},
  recipients = [],
  attachments = [],
  rootTable
}: OutlookFixture = {}): Buffer {
  const entries: Entry[] = []

  function addStorage (name: string, type: TypeEnum, fields: Record<string, string | Buffer | number>): number {
    const children: number[] = []
    const index = entries.push({ name, type, length: 0, children }) - 1
    const properties = Object.entries(fields)
    const headerSize = type === TypeEnum.ROOT ? 32 : 8
    const table = Buffer.alloc(headerSize + properties.length * 16)
    if (type === TypeEnum.ROOT) {
      table.writeUInt32LE(recipients.length, 8)
      table.writeUInt32LE(attachments.length, 12)
      table.writeUInt32LE(recipients.length, 16)
      table.writeUInt32LE(attachments.length, 20)
    }

    function addStream (name: string, bytes: Buffer): void {
      // The CFB writer reads from the beginning of the backing array.
      const content = Uint8Array.from(bytes)
      children.push(
        entries.push({ name, type: TypeEnum.DOCUMENT, length: content.length, binaryProvider: () => content }) - 1
      )
    }

    for (const [i, [tag, value]] of properties.entries()) {
      const offset = headerSize + i * 16
      table.writeUInt32LE(parseInt(tag, 16), offset)
      table.writeUInt32LE(6, offset + 4)
      if (typeof value === 'number') {
        table.writeUInt32LE(value, offset + 8)
      } else {
        const bytes = typeof value === 'string' ? Buffer.from(value + '\0', 'utf16le') : value
        table.writeUInt32LE(bytes.length, offset + 8)
        addStream(`__substg1.0_${tag}`, bytes)
      }
    }

    if (type !== TypeEnum.ROOT || rootTable === undefined) {
      addStream('__properties_version1.0', table)
    } else if (rootTable === 'short') {
      addStream('__properties_version1.0', table.subarray(0, 31))
    } else if (rootTable === 'trailing') {
      addStream('__properties_version1.0', Buffer.concat([table, Buffer.alloc(4, 0xff)]))
    } else if (rootTable === 'duplicate') {
      addStream('__properties_version1.0', Buffer.concat([table, table.subarray(32, 48)]))
    }
    return index
  }

  addStorage('Root Entry', TypeEnum.ROOT, { '001a001f': 'IPM.Note', ...fields })
  for (const [prefix, stores] of [
    ['recip', recipients],
    ['attach', attachments]
  ] as const) {
    for (const [index, fields] of stores.entries()) {
      const name = `__${prefix}_version1.0_#${index.toString(16).padStart(8, '0')}`
      entries[0].children?.push(addStorage(name, TypeEnum.DIRECTORY, fields))
    }
  }
  return Buffer.from(burn(entries))
}

export function plainOutlookFixture (): Buffer {
  return outlookFixture({
    fields: {
      '0c1a001f': 'Tavi Quartz',
      '0c1f001f': 'tavi.quartz@example.org',
      '0037001f': 'Subj Meridian',
      '1000001f': 'Body Orchard'
    },
    recipients: [
      { '0c150003': 1, '3001001f': 'Miri Reed', '3003001f': 'to@example.com' },
      { '0c150003': 2, '3001001f': 'Pavo Finch', '3003001f': 'cc@example.com' }
    ]
  })
}

export function bodylessOutlookFixture (): Buffer {
  // The RTF property uses the uncompressed MELA representation.
  const rtf = Buffer.from('{\\rtf1 Synthetic RTF body}')
  const header = Buffer.alloc(16)
  header.writeUInt32LE(rtf.length + 12, 0)
  header.writeUInt32LE(rtf.length, 4)
  header.write('MELA', 8)
  return outlookFixture({
    fields: {
      '0037001f': 'Simple Juniper',
      '0c1a001f': 'Tavi Quartz',
      '10090102': Buffer.concat([header, rtf])
    }
  })
}
