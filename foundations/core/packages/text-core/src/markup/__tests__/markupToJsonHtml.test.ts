import { markupToJSON } from '../utils'

describe('markupToJSON legacy HTML fallback', () => {
  it('converts legacy HTML paragraphs to clean text nodes and strips script tags', () => {
    const doc = markupToJSON('<p>Hello &amp; welcome</p><script>alert(1)</script><p>Second line</p>')
    expect(doc.content?.map((n) => n.content?.[0]?.text)).toEqual(['Hello & welcome', 'Second line'])
  })

  it('preserves plain text starting with angle brackets such as email addresses', () => {
    const doc = markupToJSON('<alice@example.com> sent a note')
    expect(doc.content?.[0]?.content?.[0]?.text).toBe('<alice@example.com> sent a note')
  })
})
