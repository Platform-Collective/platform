/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { Schema } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { EditorView } from '@tiptap/pm/view'
import { LinkClickHandlerPlugin } from '../linkKeymap'

jest.mock('@hcengineering/ui', () => ({ showPopup: jest.fn() }))
jest.mock('../../toolbar/toolbar', () => ({ hideTextEditorToolbar: jest.fn(), registerToolbarProvider: jest.fn() }))
jest.mock('../../embed/embed', () => ({ resolveLinkCursor: jest.fn() }))
jest.mock('../../../LinkPopup.svelte', () => ({}))

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: { content: 'text*', toDOM: () => ['p', 0] },
    text: {}
  },
  marks: {
    link: {
      attrs: { href: { default: '' }, target: { default: '_blank' } },
      toDOM: (mark) => ['a', mark.attrs, 0]
    }
  }
})

const href = 'https://example.com'
const link = schema.marks.link.create({ href })
const doc = schema.node('doc', null, [
  schema.node('paragraph', null, [schema.text('Edit '), schema.text('link', [link]), schema.text(' here')])
])

describe('link clicks in the editor', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each([
    ['plain editable click', true, {}, false],
    ['Ctrl editable click', true, { ctrlKey: true }, true],
    ['Cmd editable click', true, { metaKey: true }, true],
    ['Alt editable click', true, { altKey: true }, false],
    ['Shift editable click', true, { shiftKey: true }, false],
    ['plain read-only click', false, {}, true]
  ])('%s', (_label, editable, modifiers, shouldOpen) => {
    const plugin = LinkClickHandlerPlugin({ type: schema.marks.link })
    const view = new EditorView(document.createElement('div'), {
      state: EditorState.create({ doc, plugins: [plugin] }),
      editable: () => editable
    })
    const open = jest.spyOn(window, 'open').mockReturnValue(null)
    try {
      const event = new MouseEvent('click', modifiers)
      expect(plugin.props.handleClick?.call(plugin, view, 8, event)).toBe(shouldOpen)
      if (shouldOpen) expect(open).toHaveBeenCalledWith(href, '_blank')
      else expect(open).not.toHaveBeenCalled()
    } finally {
      view.destroy()
    }
  })
})
