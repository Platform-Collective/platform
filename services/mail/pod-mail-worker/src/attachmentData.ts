// SPDX-License-Identifier: EPL-2.0

import { type BoundaryPart, type MimePart } from './mimeParser'

/**
 * Encodes all files of a parsed message in base64. `readEml` returns files as base64 only if they had this encoding in
 * the message. Files with another encoding, usually texts, were decoded a second time, which destroyed them.
 */
export function encodeAttachments (part: MimePart | BoundaryPart): void {
  if (typeof part.body !== 'string') {
    for (const child of part.body) {
      if (child !== null && typeof child !== 'string') encodeAttachments(child.part)
    }
    return
  }

  const isText = /^text\/(plain|html)\b/i.test(part.headers['Content-Type'] ?? '')
  const disposition = part.headers['Content-Disposition']
  if (isText && disposition === undefined) return
  if (
    isText &&
    disposition !== undefined &&
    /^inline(?:\s*;|\s*$)/i.test(disposition) &&
    !/(?:^|;)[ \t]*(?:filename|name)\*?[ \t]*=/i.test(disposition) &&
    !/(?:^|;)[ \t]*(?:filename|name)\*?[ \t]*=/i.test(part.headers['Content-Type'] ?? '')
  ) {
    delete part.headers['Content-Disposition']
    return
  }

  const encoding = part.headers['Content-Transfer-Encoding']?.toLowerCase()
  if (encoding === 'base64') return
  part.body = getData(part.body, encoding).toString('base64')
  part.headers['Content-Transfer-Encoding'] = 'base64'
}

function getData (body: string, encoding: string | undefined): Buffer {
  if (encoding !== 'quoted-printable') return Buffer.from(body)
  // Every character stands for one byte here, so the charset of the file does not matter
  const bytes = Buffer.from(body.replace(/=[ \t]*(\r?\n|$)/g, '')).toString('latin1')
  return Buffer.from(
    bytes.replace(/=([0-9A-F]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))),
    'latin1'
  )
}
