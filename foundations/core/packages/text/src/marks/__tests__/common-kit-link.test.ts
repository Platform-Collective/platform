// SPDX-License-Identifier: EPL-2.0

import { getExtensionField, type Mark, type PasteRule, type PasteRuleMatch } from '@tiptap/core'
import { CommonKitFactory } from '../../kits/common-kit'
import type { LinkOptions } from '../../tiptapExtensions'

// Use the kit that consumers use, so these tests also run on the unfixed base.
function configuredLink (): Mark<LinkOptions> {
  const { extension, options } = CommonKitFactory((extension, options) => ({
    extension,
    options: options ?? true
  })).link
  return extension.configure(typeof options === 'object' ? options : {})
}

function pastedLinks (text: string): PasteRuleMatch[] {
  const link = configuredLink()
  const rules: PasteRule[] =
    getExtensionField(link, 'addPasteRules', { name: link.name, options: link.options })?.() ?? []
  return rules.flatMap((rule) => (typeof rule.find === 'function' ? (rule.find(text) ?? []) : []))
}

describe('CommonKit automatic links', () => {
  it('does not autolink bare dotted names while typing', () => {
    const link = configuredLink()
    expect(link.options.shouldAutoLink('Namespace.Chat')).toBe(false)
    expect(link.options.shouldAutoLink('Component.cs')).toBe(false)
    expect(link.options.shouldAutoLink('example.com/path')).toBe(false)
    expect(link.options.shouldAutoLink('example.com/users/@alice')).toBe(false)
    expect(link.options.shouldAutoLink('example.com:8080/path')).toBe(false)
    expect(link.options.shouldAutoLink('mailto:user@example.com')).toBe(true)
    expect(link.options.shouldAutoLink('https://example.com')).toBe(true)
    expect(link.options.shouldAutoLink('www.example.com')).toBe(true)
    expect(link.options.shouldAutoLink('user@example.com')).toBe(true)
  })

  it('does not link bare dotted names in pasted logs', () => {
    expect(pastedLinks('Namespace.Chat Component.cs example.com')).toEqual([])
    expect(pastedLinks('https://example.com www.example.com user@example.com').map((m) => m.text)).toEqual([
      'https://example.com',
      'www.example.com',
      'user@example.com'
    ])
  })

  it('keeps markup delimiters out of pasted URLs and preserves original offsets (#217)', () => {
    const text = '<https://example.com> "https://example.org"'
    const matches = pastedLinks(text)
    expect(matches.map((m) => m.text)).toEqual(['https://example.com', 'https://example.org'])
    for (const match of matches) {
      expect(text.slice(match.index, match.index + match.text.length)).toBe(match.text)
    }
    expect(configuredLink().config.inclusive).toBe(false)
  })
})
