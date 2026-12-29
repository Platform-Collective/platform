// SPDX-License-Identifier: EPL-2.0

import { type ParsedEmlJson } from 'eml-parse-js'

export type BoundaryPart = Exclude<Exclude<ParsedEmlJson['body'], string | undefined>[number], null>['part']

export interface MimePart extends ParsedEmlJson {
  /** Unfolded headers. Names as in the message, except those in KNOWN_HEADERS. The first of several equal ones wins. */
  headers: Record<string, string | undefined>
  /** The parts of a multipart message, otherwise the content as it was sent */
  body: NonNullable<ParsedEmlJson['body']>
}

const KNOWN_HEADERS = ['Content-Type', 'Content-Transfer-Encoding', 'Content-Disposition', 'Content-ID']

/** The nesting comes from the sender */
const MAX_DEPTH = 50

/**
 * Splits a message into its parts, see RFC 2046, section 5.1. The line break before a boundary and all text behind the
 * last boundary do not belong to a part. `parseEml` adds them to the last one, which changes attached files.
 */
export function parseMime (message: string, depth = 0): MimePart {
  // A message or part can start with an empty line if it has no headers
  const separator = /^\r?\n|\r?\n\r?\n/.exec(message)
  const headers = parseHeaders(separator !== null ? message.slice(0, separator.index) : message)
  const content = separator !== null ? message.slice(separator.index + separator[0].length) : ''

  const boundary = getBoundary(headers['Content-Type'])
  if (boundary === undefined || depth >= MAX_DEPTH) return { headers, body: content }
  return {
    headers,
    body: splitParts(content, boundary).map((part) => ({
      boundary,
      // The library requires Content-Type here although completeBoundary creates parts without headers.
      part: parseMime(part, depth + 1) as BoundaryPart
    }))
  }
}

function parseHeaders (text: string): MimePart['headers'] {
  const headers: MimePart['headers'] = {}
  for (const line of text.replace(/\r?\n(?=[ \t])/g, '').split(/\r?\n/)) {
    const match = /^([\w-]+)[ \t]*:(.*)$/.exec(line)
    if (match === null) continue
    const name = KNOWN_HEADERS.find((known) => known.toLowerCase() === match[1].toLowerCase()) ?? match[1]
    headers[name] ??= match[2].trim()
  }
  return headers
}

function getBoundary (contentType: string | undefined): string | undefined {
  if (contentType === undefined || !/^multipart\//i.test(contentType)) return undefined
  const match = /;\s*boundary\s*=\s*(?:"([^"]+)"|([^\s;"]+))/i.exec(contentType)
  return match?.[1] ?? match?.[2]
}

function splitParts (content: string, boundary: string): string[] {
  const escaped = boundary.trimEnd().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const delimiters = content.matchAll(new RegExp(`(?:^|\\r?\\n)--${escaped}(--)?[ \\t]*(?=\\r?\\n|$)`, 'g'))
  const parts: string[] = []
  let start: number | undefined
  for (const delimiter of delimiters) {
    if (start !== undefined) parts.push(getPart(content, start, delimiter.index))
    if (delimiter[1] !== undefined) return parts
    start = delimiter.index + delimiter[0].length
  }
  // The end of the message is missing
  if (start !== undefined) parts.push(getPart(content, start, content.length))
  return parts
}

/** The line break after a boundary belongs to the boundary */
function getPart (content: string, start: number, end: number): string {
  return content.slice(start, end).replace(/^\r?\n/, '')
}
