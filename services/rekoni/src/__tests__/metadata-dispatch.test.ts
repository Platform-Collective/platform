// SPDX-License-Identifier: EPL-2.0

import { MeasureMetricsContext } from '@hcengineering/core'
import { extract } from '../extractors'
import { bodylessOutlookFixture, outlookFixture, plainOutlookFixture } from './outlook-fixture'

const MSG_TYPE = 'application/vnd.ms-outlook'

describe('MSG metadata dispatch', () => {
  const ctx = new MeasureMetricsContext('test', {})

  it('extracts sender, recipients, subject, and plain body', async () => {
    const data = plainOutlookFixture()

    const { matched, content, error } = await extract(ctx, '123e4567-e89b-42d3-a456-426614174000', MSG_TYPE, data)

    expect(matched).toBe(true)
    expect(error).toBeUndefined()
    for (const term of ['Tavi Quartz', 'tavi.quartz@example.org', 'to@example.com', 'cc@example.com', 'Subj', 'Body']) {
      expect(content).toContain(term)
    }
  })

  it('converts an HTML-only body to searchable text', async () => {
    const data = outlookFixture({ fields: { '10130102': Buffer.from('<p>HtmlUnique body text</p>') } })

    const { matched, content, error } = await extract(ctx, 'message-html.msg', MSG_TYPE, data)

    expect(matched).toBe(true)
    expect(error).toBeUndefined()
    expect(content).toContain('HtmlUnique body text')
    expect(content).not.toContain('<p>')
  })

  it('indexes visible attachment names without hidden names or payloads', async () => {
    const data = outlookFixture({
      fields: { '1000001f': 'Body Orchard' },
      attachments: [
        { '3707001f': 'visible.zz', '37010102': Buffer.from('PAYLOADVISIBLE') },
        { '3707001f': 'hidden.zzzzz', '37010102': Buffer.from('PAYLOADHIDDEN'), '7ffe000b': 1 }
      ]
    })

    const { matched, content, error } = await extract(ctx, 'message-attachments.msg', MSG_TYPE, data)

    expect(matched).toBe(true)
    expect(error).toBeUndefined()
    expect(content).toContain('visible.zz')
    expect(content).not.toContain('hidden.zzzzz')
    expect(content).not.toContain('PAYLOADVISIBLE')
    expect(content).not.toContain('PAYLOADHIDDEN')
  })

  it('rejects a compound file without its root properties table', async () => {
    const data = outlookFixture({ rootTable: 'missing' })

    const { matched, content, error } = await extract(ctx, 'neutral-smoke.msg', MSG_TYPE, data)

    expect(matched).toBe(true)
    expect(content).toBe('')
    expect(error).toBeDefined()
  })

  it('rejects a non-mail Outlook item', async () => {
    const data = outlookFixture({ fields: { '001a001f': 'IPM.Contact', '1000001f': 'Body Orchard' } })

    const { matched, content, error } = await extract(ctx, 'non-mail.msg', MSG_TYPE, data)

    expect(matched).toBe(true)
    expect(content).toBe('')
    expect(error).toBeDefined()
  })

  it('indexes a mail item without a plain or HTML body', async () => {
    const data = bodylessOutlookFixture()

    const { matched, content, error } = await extract(ctx, 'message-without-body.msg', MSG_TYPE, data)

    expect(matched).toBe(true)
    expect(content).toContain('Simple Juniper')
    expect(content).toContain('Tavi Quartz')
    expect(error).toBeUndefined()
  })

  it.each(['', ' \r\n\t '])('uses encoded HTML when plain text is blank (%j)', async (plain) => {
    const data = outlookFixture({
      fields: {
        '1000001f': plain,
        '10130102': Buffer.from('<p>VelvetCafé</p>', 'latin1'),
        '3fde0003': 1252,
        '3ffd0003': 65001
      }
    })

    const { content, error } = await extract(ctx, 'encoded.oft', MSG_TYPE, data)

    expect(content).toContain('VelvetCafé')
    expect(content).not.toContain('<p>')
    expect(error).toBeUndefined()
  })

  it.each([
    ['0e04001f', 'Marlo Sundial'],
    ['0e03001f', 'Neri Lantern'],
    ['0042001f', 'Zadie Thistle'],
    ['5d01001f', 'thistle@example.org']
  ])('indexes display or fallback property %s', async (tag, term) => {
    const data = outlookFixture({ fields: { [tag]: term, '1000001f': 'Body Orchard' } })

    const { content, error } = await extract(ctx, 'display.msg', MSG_TYPE, data)

    expect(content).toContain(term)
    expect(error).toBeUndefined()
  })

  it('omits oversized metadata and falls back from an oversized plain body', async () => {
    const data = outlookFixture({
      fields: {
        '0037001f': 'x'.repeat(4096) + 'OversizedSubject',
        '1000001f': 'x'.repeat(256 * 1024) + 'OversizedBody',
        '10130102': Buffer.from('<p>BoundedFallback</p>')
      }
    })

    const { content, error } = await extract(ctx, 'oversized.msg', MSG_TYPE, data)

    expect(content).toBe('BoundedFallback')
    expect(error).toBeUndefined()
  })

  it.each(['short', 'unaligned', 'duplicate'] as const)('rejects a %s root properties table', async (rootTable) => {
    const data = outlookFixture({ rootTable, fields: { '1000001f': 'Body Orchard' } })

    const { matched, content, error } = await extract(ctx, 'invalid-table.msg', MSG_TYPE, data)

    expect(matched).toBe(true)
    expect(content).toBe('')
    expect(error).toBeDefined()
  })

  it('returns the standard extraction failure for malformed MSG data', async () => {
    const { matched, content, error } = await extract(ctx, 'broken.msg', MSG_TYPE, Buffer.from('not an MSG file'))

    expect(matched).toBe(true)
    expect(content).toBe('')
    expect(error).toBeDefined()
  })

  it('prioritizes normalized Outlook MIME over a PDF filename', async () => {
    const data = plainOutlookFixture()

    const { matched, content, error } = await extract(
      ctx,
      'report.pdf',
      ' Application/VND.MS-Outlook ; charset=binary',
      data
    )

    expect(matched).toBe(true)
    expect(error).toBeUndefined()
    expect(content).toContain('Subj')
    expect(content).toContain('Body')
  })

  it.each([
    ['message.msg', ''],
    ['message.oft', 'application/octet-stream'],
    ['message.MSG', 'binary/octet-stream']
  ])('infers Outlook content from %s with generic MIME %s', async (fileName, type) => {
    const data = plainOutlookFixture()

    const { matched, content, error } = await extract(ctx, fileName, type, data)

    expect(matched).toBe(true)
    expect(error).toBeUndefined()
    expect(content).toContain('Subj')
  })

  it('does not infer Outlook content from a .msg name with an unrelated MIME', async () => {
    const data = plainOutlookFixture()

    const { matched, content, error } = await extract(ctx, 'image.msg', 'image/png', data)

    expect(matched).toBe(false)
    expect(content).toBe('')
    expect(error).toBeUndefined()
  })

  it('leaves unsupported content unmatched', async () => {
    const { matched, content, error } = await extract(ctx, 'notes.txt', 'text/plain', Buffer.from('plain text'))

    expect(matched).toBe(false)
    expect(content).toBe('')
    expect(error).toBeUndefined()
  })

  it('leaves EML dispatch unchanged', async () => {
    const eml = Buffer.from('Subject: Quarterly planning\r\n\r\nReview the neutral agenda.')
    const { matched, content, error } = await extract(ctx, 'message.eml', 'message/rfc822', eml)

    expect(matched).toBe(false)
    expect(content).toBe('')
    expect(error).toBeUndefined()
  })
})
