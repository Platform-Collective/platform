/** @jest-environment jsdom */
//
// Copyright © 2026 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.
//

import { type Asset } from '@hcengineering/platform'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { type Node, Schema } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { LeftMenuExtension } from './leftMenu'
import {
  createEndZone,
  endZoneClassName,
  hasInsertSlotAtEnd,
  prepareCommandAtEnd,
  prepareInsertAtEnd
} from './leftMenuEnd'

jest.mock('@hcengineering/ui', () => ({}))

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*' },
    codeBlock: { group: 'block', content: 'text*', code: true },
    text: {}
  }
})

function docOf (...blocks: Array<[name: 'paragraph' | 'codeBlock', text: string]>): Node {
  return schema.node(
    'doc',
    null,
    blocks.map(([name, text]) => schema.node(name, null, text !== '' ? [schema.text(text)] : []))
  )
}

describe('hasInsertSlotAtEnd', () => {
  it('is true only when the document ends with an empty paragraph', () => {
    expect(hasInsertSlotAtEnd(docOf(['codeBlock', 'code'], ['paragraph', '']))).toBe(true)
    expect(hasInsertSlotAtEnd(docOf(['paragraph', 'text']))).toBe(false)
    expect(hasInsertSlotAtEnd(docOf(['paragraph', 'text'], ['codeBlock', 'code']))).toBe(false)
    expect(hasInsertSlotAtEnd(docOf(['codeBlock', '']))).toBe(false)
  })
})

describe('prepareInsertAtEnd', () => {
  it('appends an empty paragraph after a trailing block and returns the position before it', () => {
    const doc = docOf(['paragraph', 'text'], ['codeBlock', 'code'])
    const tr = EditorState.create({ schema, doc }).tr
    const pos = prepareInsertAtEnd(tr)

    expect(tr.docChanged).toBe(true)
    expect(pos).toBe(doc.content.size)
    expect(tr.doc.childCount).toBe(3)
    expect(tr.doc.nodeAt(pos)?.type.name).toBe('paragraph')
    expect(tr.doc.nodeAt(pos)?.content.size).toBe(0)
  })

  it('appends an empty paragraph after a non-empty trailing paragraph', () => {
    const doc = docOf(['paragraph', 'text'])
    const tr = EditorState.create({ schema, doc }).tr
    const pos = prepareInsertAtEnd(tr)

    expect(pos).toBe(doc.content.size)
    expect(tr.doc.childCount).toBe(2)
    expect(tr.doc.child(0).textContent).toBe('text')
  })

  it('reuses an existing empty trailing paragraph without changing the document', () => {
    const doc = docOf(['codeBlock', 'code'], ['paragraph', ''])
    const tr = EditorState.create({ schema, doc }).tr
    const pos = prepareInsertAtEnd(tr)

    expect(tr.docChanged).toBe(false)
    expect(pos).toBe(doc.child(0).nodeSize)
    expect(tr.doc.nodeAt(pos)?.type.name).toBe('paragraph')
  })
})

describe('createEndZone', () => {
  it('reserves space after the editor instead of covering following controls', () => {
    const zone = createEndZone(20)

    expect(zone.style.position).toBe('relative')
    expect(zone.style.width).toBe('100%')
    expect(zone.style.height).toBe('20px')
    // The zone sits outside the editor, so it must not look like a second editable element.
    expect(zone.hasAttribute('contenteditable')).toBe(false)
  })
})

it('keeps the end hover target outside the editable selection and removes it when no longer needed', () => {
  const container = document.createElement('div')
  const editor = new Editor({
    element: container,
    content: '<p>Existing description</p>',
    extensions: [
      StarterKit,
      LeftMenuExtension.configure({
        className: 'left-menu',
        height: 20,
        items: [{ id: 'table', label: 'Table', icon: 'table' as Asset }]
      })
    ]
  })
  const zone = (): Element | null => container.querySelector('.' + endZoneClassName)

  try {
    expect(zone()).not.toBeNull()
    expect(zone()?.parentElement).toBe(editor.view.dom.parentElement)
    const range = document.createRange()
    range.selectNodeContents(editor.view.dom)
    expect(range.intersectsNode(zone()!)).toBe(false)

    editor.commands.setContent('<p>Existing description</p><p></p>')
    expect(zone()).not.toBeNull()
    editor.commands.setContent('<p>Existing description</p>')
    expect(zone()).not.toBeNull()
    editor.setEditable(false)
    expect(zone()).toBeNull()
    editor.setEditable(true)
    expect(zone()).not.toBeNull()
  } finally {
    editor.destroy()
  }
  expect(zone()).toBeNull()
})

it('does not attach an end hover target in compact composers without block menu items', () => {
  const container = document.createElement('div')
  const editor = new Editor({
    element: container,
    content: '<p>Comment</p>',
    extensions: [StarterKit, LeftMenuExtension]
  })
  const zone = (): Element | null => container.querySelector('.' + endZoneClassName)

  try {
    expect(zone()).toBeNull()
  } finally {
    editor.destroy()
  }
})

describe('prepareCommandAtEnd', () => {
  it('defers changes and combines the trailing paragraph and insertion in one undo step', () => {
    const editor = new Editor({
      element: document.createElement('div'),
      extensions: [StarterKit],
      content: '<pre><code>code</code></pre>'
    })
    const initial = editor.getJSON()

    try {
      const { chain, pos } = prepareCommandAtEnd(editor)
      expect(editor.getJSON()).toEqual(initial)

      expect(chain.insertContentAt(pos, { type: 'horizontalRule' }).run()).toBe(true)
      expect(editor.state.doc.childCount).toBe(3)
      expect(editor.state.doc.child(1).type.name).toBe('horizontalRule')
      expect(editor.state.doc.lastChild?.type.name).toBe('paragraph')
      const result = editor.getJSON()
      expect(editor.commands.undo()).toBe(true)
      expect(editor.getJSON()).toEqual(initial)
      expect(editor.commands.redo()).toBe(true)
      expect(editor.getJSON()).toEqual(result)
    } finally {
      editor.destroy()
    }
  })

  it('inserts a direct block before an existing empty trailing paragraph', () => {
    const editor = new Editor({
      element: document.createElement('div'),
      extensions: [StarterKit],
      content: '<pre><code>code</code></pre><p></p>'
    })

    try {
      const { chain, pos } = prepareCommandAtEnd(editor)
      expect(chain.insertContentAt(pos, { type: 'horizontalRule' }).run()).toBe(true)
      expect(editor.state.doc.childCount).toBe(3)
      expect(editor.state.doc.child(0).type.name).toBe('codeBlock')
      expect(editor.state.doc.child(1).type.name).toBe('horizontalRule')
      expect(editor.state.doc.lastChild?.type.name).toBe('paragraph')
      expect(editor.state.doc.lastChild?.content.size).toBe(0)
    } finally {
      editor.destroy()
    }
  })
})
