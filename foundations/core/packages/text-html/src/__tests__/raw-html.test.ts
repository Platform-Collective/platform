// SPDX-License-Identifier: EPL-2.0

import { MarkupNodeType, type MarkupNode } from '@hcengineering/text-core'
import { htmlToMarkup } from '..'

function text(value: string): MarkupNode {
  return { type: MarkupNodeType.text, text: value }
}

function paragraph(...content: MarkupNode[]): MarkupNode {
  return { type: MarkupNodeType.paragraph, content }
}

describe('raw HTML boundaries', () => {
  it('ends an implicitly closed footer before the table closing tag', () => {
    const doc = htmlToMarkup('<table><tfoot><tr><td>A</td></tr></table><p>After</p>')

    expect(doc).toMatchObject({
      type: MarkupNodeType.doc,
      content: [{ type: MarkupNodeType.table, content: [text('<tfoot><tr><td>A</td></tr>')] }, paragraph(text('After'))]
    })
  })

  it('ends an implicitly closed raw element before the next opening tag', () => {
    const doc = htmlToMarkup('<select>First<input value="A"><p>After</p>')

    expect(doc).toMatchObject({
      type: MarkupNodeType.doc,
      content: [paragraph(text('<select>First')), paragraph(text('<input value="A">')), paragraph(text('After'))]
    })
  })

  it.each([
    '<aside><custom-tag>A</custom-tag></aside>',
    '<aside><span>A</span><!-- comment --></aside>',
    '<custom-tag />',
    '<wbr>',
    '<aside></aside>',
    '<aside>A</aside >'
  ])('preserves %s before the next paragraph and at EOF', (html) => {
    expect(htmlToMarkup(`${html}<p>After</p>`)).toMatchObject({
      type: MarkupNodeType.doc,
      content: [paragraph(text(html)), paragraph(text('After'))]
    })
    expect(htmlToMarkup(html)).toMatchObject({
      type: MarkupNodeType.doc,
      content: [paragraph(text(html))]
    })
  })

  it.each([
    '<aside>A&amp;B',
    '<aside>',
    '<aside><custom-tag>A</custom-tag>',
    '<aside>A<custom-tag data-x="unfinished',
    '<aside>A</aside '
  ])(
    'preserves an unclosed raw element at EOF: %s',
    (html) => {
      expect(htmlToMarkup(html)).toMatchObject({
        type: MarkupNodeType.doc,
        content: [paragraph(text(html))]
      })
    }
  )

  it('preserves entities inside raw HTML and decodes them outside it', () => {
    expect(htmlToMarkup('<aside>A&amp;B</aside><p>&lt;&amp;&gt;</p>')).toMatchObject({
      type: MarkupNodeType.doc,
      content: [paragraph(text('<aside>A&amp;B</aside>')), paragraph(text('<'), text('&'), text('>'))]
    })
  })
})
