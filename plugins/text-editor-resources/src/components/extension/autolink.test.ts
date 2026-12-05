/**
 * @jest-environment jsdom
 * @jest-environment-options {"customExportConditions":["node","node-addons"]}
 */
// SPDX-License-Identifier: EPL-2.0

import { CommonKit } from '@hcengineering/text'
import { Editor } from '@tiptap/core'

describe('automatic links in the shared editor kit', () => {
  let editor: Editor

  beforeEach(() => {
    editor = new Editor({
      element: document.createElement('div'),
      extensions: [CommonKit],
      content: '<p></p>'
    })
  })

  afterEach(() => {
    editor.destroy()
  })

  function paste (text: string): void {
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', {
      value: { getData: (type: string) => (type === 'text/plain' ? text : '') }
    })
    editor.view.dom.dispatchEvent(event)
  }

  function type (text: string): void {
    editor.view.dispatch(editor.state.tr.insertText(text))
    editor.view.dispatch(editor.state.tr.insertText(' '))
  }

  function links (): Array<{ text: string, href: string }> {
    const result: Array<{ text: string, href: string }> = []
    editor.state.doc.descendants((node) => {
      const link = node.marks.find((mark) => mark.type.name === 'link')
      if (node.text !== undefined && link !== undefined) result.push({ text: node.text, href: link.attrs.href })
    })
    return result
  }

  for (const input of ['Namespace.Chat', 'example.com/users/@alice', 'example.com:8080/path']) {
    it(`leaves typed ${input} as plain text`, () => {
      type(input)
      expect(editor.state.doc.textContent).toBe(input + ' ')
      expect(links()).toEqual([])
    })

    it(`leaves pasted ${input} as plain text`, () => {
      paste(input)
      expect(editor.state.doc.textContent).toBe(input)
      expect(links()).toEqual([])
    })
  }

  it('links an explicit URL when typed', () => {
    const text = 'https://example.com/path'
    type(text)
    expect(links()).toEqual([{ text, href: text }])
  })

  for (const text of ['user@example.com', 'support#ops@example.com']) {
    it(`marks the full address when typing ${text}`, () => {
      type(text)
      expect(links()).toEqual([{ text, href: 'mailto:' + text }])
    })

    it(`marks the full address when pasting ${text}`, () => {
      paste(text)
      expect(links()).toEqual([{ text, href: 'mailto:' + text }])
    })
  }

  it.each([
    ['https://example.com', 'https://example.com'],
    ['example.com', 'http://example.com']
  ])('preserves pasting %s onto selected text', (text, href) => {
    editor.commands.insertContent('release notes')
    editor.commands.setTextSelection({ from: 1, to: 14 })
    paste(text)
    expect(editor.state.doc.textContent).toBe('release notes')
    expect(links()).toEqual([{ text: 'release notes', href }])
  })
})
