// SPDX-License-Identifier: EPL-2.0

import { extname } from 'path'
import { openCompoundFile } from './compound-file'
import { convertString } from './html'
import { type DocumentExtractor } from './types'

type Storage = ReturnType<typeof openCompoundFile>

const MSG_TYPE = 'application/vnd.ms-outlook'
const GENERIC_TYPES = new Set(['', 'application/octet-stream', 'binary/octet-stream'])
const PROPERTIES_STREAM = '__PROPERTIES_VERSION1.0'
const MAX_PROPERTIES_BYTES = 64 * 1024
const MAX_FIELD_BYTES = 8192
const MAX_BODY_LENGTH = 256 * 1024
const MAX_HTML_BYTES = 2 * 1024 * 1024

export const msgExtractor: DocumentExtractor = {
  async isMatch (fileName: string, type: string | false): Promise<boolean> {
    if (type === false) return false
    const normalizedType = type.split(';')[0].trim().toLowerCase()
    if (normalizedType === MSG_TYPE) return true
    if (!GENERIC_TYPES.has(normalizedType)) return false
    const extension = extname(fileName).toLowerCase()
    return extension === '.msg' || extension === '.oft'
  },

  async extract (_fileName: string, _type: string, data): Promise<string> {
    const root = openCompoundFile(data)
    const properties = readProperties(root, 32)
    const ansi = codepageDecoder(properties.get(0x3ffd0003) ?? properties.get(0x3fde0003))
    const text = (id: string): string => readText(root, id, ansi)
    const messageClass = text('001A')
    if (messageClass !== 'IPM.Note' && !messageClass.startsWith('IPM.Note.')) {
      throw new Error('Unsupported Outlook message class')
    }

    const sender = text('0C1A') || text('0042')
    const address = text('5D01') || text('0C1F')
    const to = [text('0E04')]
    const cc = [text('0E03')]
    const attachments: string[] = []
    for (const [name, storage] of root.storages()) {
      if (/^__RECIP_VERSION1\.0_#[0-9A-F]{8}$/.test(name)) {
        const recipientType = readProperties(storage, 8).get(0x0c150003)
        if (recipientType !== 1 && recipientType !== 2) continue
        const recipients = recipientType === 1 ? to : cc
        recipients.push(
          readText(storage, '3001', ansi),
          readText(storage, '39FE', ansi) || readText(storage, '3003', ansi)
        )
      } else if (/^__ATTACH_VERSION1\.0_#[0-9A-F]{8}$/.test(name)) {
        if (((readProperties(storage, 8).get(0x7ffe000b) ?? 0) & 0xffff) !== 0) continue
        const filename =
          readText(storage, '3707', ansi) || readText(storage, '3704', ansi) || readText(storage, '3001', ansi)
        if (filename === '') continue
        const basename = filename.split(/[\\/]/).at(-1) ?? ''
        const cleaned = cleanText(basename, 240)
          .replace(/[\p{Cf}\u2028\u2029]/gu, '')
          .replace(/[<>:"|?*]/g, '_')
          .replace(/[. ]+$/, '')
        attachments.push(cleaned || 'attachment')
      }
    }

    const plain = readText(root, '1000', ansi, MAX_BODY_LENGTH * 2, MAX_BODY_LENGTH)
    const html = plain === '' ? readHtml(root, codepageDecoder(properties.get(0x3fde0003))) : ''
    return [sender, address, ...new Set(to), ...new Set(cc), text('0037'), plain || html, ...attachments]
      .filter(Boolean)
      .join('\n')
  }
}

function readProperties (storage: Storage, headerSize: number): Map<number, number> {
  const table = storage.read(PROPERTIES_STREAM, MAX_PROPERTIES_BYTES)
  if (table === undefined || table.length < headerSize || (table.length - headerSize) % 16 !== 0) {
    throw new Error('Invalid Outlook properties table')
  }
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength)
  const properties = new Map<number, number>()
  for (let offset = headerSize; offset < table.length; offset += 16) {
    const tag = view.getUint32(offset, true)
    if (properties.has(tag)) throw new Error('Duplicate Outlook property')
    properties.set(tag, view.getUint32(offset + 8, true))
  }
  return properties
}

function codepageDecoder (codepage = 1252): TextDecoder {
  const labels: Record<number, string> = {
    874: 'windows-874',
    932: 'shift_jis',
    936: 'gbk',
    949: 'euc-kr',
    950: 'big5',
    1200: 'utf-16le',
    20127: 'ascii',
    20866: 'koi8-r',
    21866: 'koi8-u',
    28591: 'iso-8859-1',
    28592: 'iso-8859-2',
    65001: 'utf-8'
  }
  return new TextDecoder(labels[codepage] ?? `windows-${codepage >= 1250 && codepage <= 1258 ? codepage : 1252}`)
}

function readText (
  storage: Storage,
  id: string,
  ansi: TextDecoder,
  byteLimit = MAX_FIELD_BYTES,
  textLimit = 4096
): string {
  const unicode = `__SUBSTG1.0_${id}001F`
  const name = storage.size(unicode) !== undefined ? unicode : `__SUBSTG1.0_${id}001E`
  if ((storage.size(name) ?? 0) > byteLimit) return ''
  const data = storage.read(name, byteLimit)
  if (data === undefined) return ''
  return cleanText((name === unicode ? new TextDecoder('utf-16le') : ansi).decode(data), textLimit)
}

function readHtml (storage: Storage, decoder: TextDecoder): string {
  const name = '__SUBSTG1.0_10130102'
  const size = storage.size(name)
  if (size === undefined) {
    const html = readText(storage, '1013', decoder, MAX_HTML_BYTES, MAX_HTML_BYTES)
    return cleanText(convertString(html), MAX_BODY_LENGTH)
  }
  if (size > MAX_HTML_BYTES) return ''
  const data = storage.read(name, MAX_HTML_BYTES)
  return data === undefined ? '' : cleanText(convertString(decoder.decode(data)), MAX_BODY_LENGTH)
}

function cleanText (value: string, limit: number): string {
  // Retain tabs, newlines and natural RTL text while removing control and direction-override characters.
  return Array.from(value.slice(0, limit).replace(/\r\n?/g, '\n'), (char) => {
    const code = char.charCodeAt(0)
    return (code < 32 && code !== 9 && code !== 10) ||
      (code >= 127 && code <= 159) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
      ? ''
      : char
  })
    .join('')
    .trim()
}
