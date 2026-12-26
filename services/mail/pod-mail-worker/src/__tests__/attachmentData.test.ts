// SPDX-License-Identifier: EPL-2.0

import { type MeasureContext } from '@hcengineering/core'

import { type MtaMessage } from '../types'
import { parseContent } from '../utils'

const ctx = { info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as MeasureContext

const text = Buffer.from('Name;Ort\r\nMüller;Köln = 1\r\n')
const latin1 = Buffer.from('M\xfcller\r\n', 'latin1')
const binary = Buffer.from([0x25, 0x50, 0x44, 0x46, 0, 0xff, 0xfe, 0x0d, 0x0a, 0xe4])

function toQuotedPrintable (data: Buffer): string {
  const encoded = [...data].map((byte) => '=' + byte.toString(16).toUpperCase().padStart(2, '0'))
  return encoded.join('').replace(/.{60}/g, '$&=\r\n')
}

function createMessage (headers: Record<string, string>, contents: string): MtaMessage {
  return {
    envelope: { from: { address: 'sender@example.com' }, to: [{ address: 'recipient@example.com' }] },
    message: { headers: Object.entries(headers).map(([name, value]) => [name, ` ${value}\r\n`]), contents }
  }
}

function createMultipart (headers: string[], body: string): MtaMessage {
  const textPart = '--sep\r\nContent-Type: text/plain\r\n\r\nHello\r\n'
  const contents = `${textPart}--sep\r\n${headers.join('\r\n')}\r\n\r\n${body}\r\n--sep--\r\n`
  return createMessage({ 'Content-Type': 'multipart/mixed; boundary="sep"' }, contents)
}

describe('data of attached files', () => {
  it.each<[string, string[], string, Buffer]>([
    [
      'quoted-printable',
      ['Content-Type: text/csv; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable'],
      toQuotedPrintable(text),
      text
    ],
    [
      'quoted-printable in another charset',
      ['Content-Type: text/plain; charset=iso-8859-1', 'content-transfer-encoding: Quoted-Printable'],
      toQuotedPrintable(latin1),
      latin1
    ],
    [
      'quoted-printable without a charset',
      ['Content-Type: application/pdf', 'Content-Transfer-Encoding: quoted-printable'],
      toQuotedPrintable(binary),
      binary
    ],
    ['8bit', ['Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: 8bit'], text.toString(), text],
    [
      'backslashes',
      ['Content-Type: text/csv', 'Content-Transfer-Encoding: 8bit'],
      'C:\\new\\test;\\\\server',
      Buffer.from('C:\\new\\test;\\\\server')
    ],
    ['no encoding', ['Content-Type: message/rfc822'], 'Subject: a\r\n\r\nTest', Buffer.from('Subject: a\r\n\r\nTest')],
    [
      'base64',
      ['Content-Type: application/pdf', 'Content-Transfer-Encoding: BASE64'],
      binary.toString('base64').replace(/.{8}/g, '$&\r\n'),
      binary
    ]
  ])('is kept with %s', async (_, headers, body, expected) => {
    const message = createMultipart([...headers, 'Content-Disposition: attachment; filename="file"'], body)

    const { content, attachments } = await parseContent(ctx, message)

    expect(content.trim()).toBe('Hello')
    expect(attachments).toMatchObject([{ name: 'file' }])
    expect(attachments[0].data.toString('hex')).toBe(expected.toString('hex'))
  })

  it.each<[string, Record<string, string>, string]>([
    [
      'base64',
      {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment;\r\n\tfilename="scan.pdf"',
        'Content-Transfer-Encoding': 'base64'
      },
      binary.toString('base64')
    ],
    [
      'quoted-printable and the name in the content type',
      { 'Content-Type': 'application/pdf; name="scan.pdf"', 'Content-Transfer-Encoding': 'quoted-printable' },
      toQuotedPrintable(binary)
    ]
  ])('is kept when the message is only a file with %s', async (_, headers, contents) => {
    const { content, attachments } = await parseContent(ctx, createMessage(headers, contents))

    expect(content).toBe('')
    expect(attachments).toMatchObject([{ name: 'scan.pdf', contentType: 'application/pdf' }])
    expect(attachments[0].data.toString('hex')).toBe(binary.toString('hex'))
  })

  it.each(['text/plain', 'text/html'])('keeps inline %s text with an attached file', async (contentType) => {
    const body = contentType === 'text/html' ? '<p>Hello inline</p>' : 'Hello inline'
    const contents =
      `--sep\r\nContent-Type: ${contentType}\r\nContent-Disposition: inline\r\n\r\n${body}\r\n` +
      '--sep\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename="file.pdf"\r\n' +
      `Content-Transfer-Encoding: base64\r\n\r\n${binary.toString('base64')}\r\n--sep--\r\n`

    const { content, attachments } = await parseContent(
      ctx,
      createMessage({ 'Content-Type': 'multipart/mixed; boundary="sep"' }, contents)
    )

    expect(content).toContain('Hello inline')
    expect(attachments).toMatchObject([{ name: 'file.pdf' }])
    expect(attachments[0].data.toString('hex')).toBe(binary.toString('hex'))
  })

  it.each([
    ['Content-Type: text/plain', 'Content-Disposition: inline; filename="inline.txt"'],
    ['Content-Type: text/plain; name="inline.txt"', 'Content-Disposition: inline']
  ])('keeps named inline text as an attachment', async (contentType, disposition) => {
    const { content, attachments } = await parseContent(ctx, createMultipart([contentType, disposition], 'file text'))

    expect(content.trim()).toBe('Hello')
    expect(attachments).toMatchObject([{ name: 'inline.txt' }])
    expect(attachments[0].data.toString()).toBe('file text')
  })

  it('does not change backslashes in the text', async () => {
    const { content } = await parseContent(ctx, createMultipart(['Content-Type: text/plain'], 'C:\\new\\test'))

    expect(content).toContain('C:\\new\\test')
  })

  it('does not contain text behind the last part of a nested message', async () => {
    const file = 'Content-Type: text/csv; name="a.csv"\r\n\r\n1;2\r\n'
    const nested = `--in.ner\r\n${file}\r\n--in.ner--\r\nend of the inner parts\r\n`
    const contents = `--sep\r\nContent-Type: multipart/mixed;\r\n boundary=in.ner\r\n\r\n${nested}\r\n--sep\r\n${file}\r\n--sep--\r\nFooter`

    const { attachments } = await parseContent(
      ctx,
      createMessage({ 'Content-Type': 'multipart/mixed; boundary="sep"' }, contents)
    )

    expect(attachments.map(({ data }) => data.toString())).toEqual(['1;2\r\n', '1;2\r\n'])
  })

  it('is kept when the end of the message is missing', async () => {
    const contents = '--sep\r\nContent-Type: text/csv; name="a.csv"\r\n\r\n1;2'

    const { attachments } = await parseContent(
      ctx,
      createMessage({ 'Content-Type': 'multipart/mixed; boundary=sep' }, contents)
    )

    expect(attachments.map(({ data }) => data.toString())).toEqual(['1;2'])
  })

  it('is not shown as text when a multipart message has no text', async () => {
    const part = 'Content-Type: application/pdf; name="a.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n'
    const contents = `--sep\r\n${part}${binary.toString('base64')}\r\n--sep--\r\n`

    const { content, attachments } = await parseContent(
      ctx,
      createMessage({ 'Content-Type': 'multipart/mixed; boundary="sep"' }, contents)
    )

    expect(content).toBe('')
    expect(attachments.map(({ data }) => data.toString('hex'))).toEqual([binary.toString('hex')])
  })
})
