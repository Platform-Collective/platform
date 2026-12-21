// SPDX-License-Identifier: EPL-2.0

const HTML_ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export function escapeMailHtml (text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ENTITIES[char])
}

export function mailExcerpt (value: string, limit: number): string | undefined {
  const clean = Array.from(value, (character) => {
    const code = character.charCodeAt(0)
    return code === 9 || code === 10 || (code >= 32 && code !== 127) ? character : ''
  })
    .join('')
    .trim()
  if (clean === '') return
  const chars = Array.from(clean.slice(0, (limit + 1) * 2))
  if (chars.length > limit) {
    return (
      chars
        .slice(0, limit - 1)
        .join('')
        .trimEnd() + '…'
    )
  }
  return clean
}

export function cleanMailLine (value: unknown): string | undefined {
  return typeof value === 'string' ? mailExcerpt(value.replace(/\s+/gu, ' '), 200) : undefined
}

export function mailParagraph (text: string): string {
  return '<p style="white-space:pre-wrap;overflow-wrap:anywhere">' + escapeMailHtml(text) + '</p>'
}
