// SPDX-License-Identifier: EPL-2.0

import { type ImportWorkspace } from './importer'
import { type Logger } from './logger'

const REDACTED = '[REDACTED]'
const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"<>]+/gi
const BEARER_PATTERN = /\bBearer\s+[^\s"',]+/gi
const JWT_PATTERN = /\beyJ[\w-]+\.[\w-]+\.[\w-]*/g
const SECRET_PARAMETER_PATTERN = /([\w-]*(?:token|secret|signature|password|credential|api[_-]?key)[\w-]*=)[^\s&"]+/gi

function redactUrlToOrigin (url: string): string {
  try {
    const { protocol, host, pathname, search, hash } = new URL(url)
    const origin = `${protocol}//${host}`
    return pathname.length > 1 || search !== '' || hash !== '' ? `${origin}/${REDACTED}` : origin
  } catch {
    return `${REDACTED} URL`
  }
}

/**
 * Makes text from an import source or a server safe for the log. Links are reduced to their origin,
 * because a path or a query can grant access to a file. Line breaks are removed to keep one entry per line.
 * @public
 */
export function sanitizeLogText (text: string): string {
  return text
    .replace(URL_PATTERN, redactUrlToOrigin)
    .replace(BEARER_PATTERN, `Bearer ${REDACTED}`)
    .replace(JWT_PATTERN, REDACTED)
    .replace(SECRET_PARAMETER_PATTERN, `$1${REDACTED}`)
    .replace(/\p{Cc}+/gu, ' ')
}

/**
 * Describes an error for the log without links or access tokens.
 * @public
 */
export function describeImportError (error: unknown): string {
  let message = error instanceof Error ? error.message : String(error)
  // Node.js reports network errors as "fetch failed" and keeps the reason in the cause.
  const code = ((error as Error | undefined)?.cause as NodeJS.ErrnoException | undefined)?.code
  if (typeof code === 'string') message = `${message} (${code})`
  message = sanitizeLogText(message).trim()
  return message === '' ? 'Unknown error' : message
}

class SafeLogger implements Logger {
  constructor (private readonly logger: Logger) {}

  log (msg: string, data?: any): void {
    this.write('log', msg, data)
  }

  error (msg: string, data?: any): void {
    this.write('error', msg, data)
  }

  private write (level: keyof Logger, msg: string, data?: any): void {
    if (data === undefined) {
      this.logger[level](sanitizeLogText(msg))
    } else {
      const text = data instanceof Error || typeof data === 'string' ? describeImportError(data) : JSON.stringify(data)
      this.logger[level](sanitizeLogText(msg), sanitizeLogText(text))
    }
  }
}

/** Wraps a logger so that every message and every argument is sanitized. */
export function createSafeLogger (logger: Logger): Logger {
  return logger instanceof SafeLogger ? logger : new SafeLogger(logger)
}

interface ContentNode {
  subdocs?: ContentNode[]
  comments?: Array<{ attachments?: unknown[] }>
}

/** Describes the parsed import data by numbers only. */
export function summarizeImport (data: ImportWorkspace): string {
  let documents = 0
  let comments = 0
  let attachments = data.attachments?.length ?? 0
  const pending: ContentNode[] = (data.spaces ?? []).flatMap((space) => space.docs as ContentNode[])
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    documents++
    comments += node.comments?.length ?? 0
    for (const comment of node.comments ?? []) attachments += comment.attachments?.length ?? 0
    for (const child of node.subdocs ?? []) pending.push(child)
  }
  const { docs, mixins, updates, files } = data.unifiedDocs ?? {}
  return Object.entries({
    'project types': data.projectTypes?.length,
    spaces: data.spaces?.length,
    documents,
    comments,
    attachments,
    'unified documents': docs?.length,
    mixins: mixins?.length,
    updates: updates?.length,
    files: files?.length
  })
    .map(([name, count]) => `${name}: ${count ?? 0}`)
    .join(', ')
}
