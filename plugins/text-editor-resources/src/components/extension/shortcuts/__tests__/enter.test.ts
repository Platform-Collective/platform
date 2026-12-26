/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { Editor, Extension } from '@tiptap/core'
import Link from '@tiptap/extension-link'
import { Plugin } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import { HandleSubmitExtension, requestEditorSubmit, SendOnEnterExtension } from '../handleSubmit'
import { HardBreakExtension } from '../../hardBreak'

jest.mock('@hcengineering/ui', () => jest.requireActual('@hcengineering/ui/src/keyboard-input'))

// Exercise the ProseMirror keymaps with real documents, transactions and DOM events.
describe('multiline editor Enter keys', () => {
  let editor: Editor
  const submit = jest.fn()

  afterEach(() => {
    editor?.destroy()
    submit.mockClear()
  })

  function create (supportSubmit = true, content = '<p>one</p>', breakLinkOnSpace?: boolean): void {
    const options = { submit: supportSubmit ? submit : undefined, breakLinkOnSpace }
    editor = new Editor({
      element: document.createElement('div'),
      extensions: [
        // Match production order: submit is installed before the code-block extension.
        HandleSubmitExtension.configure(options),
        StarterKit.configure({ hardBreak: false }),
        Link.configure({ openOnClick: false }),
        HardBreakExtension
      ],
      content
    })
    editor.commands.setTextSelection(4)
  }

  function press (modifiers: KeyboardEventInit = {}): void {
    editor.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...modifiers })
    )
  }

  describe('soft Enter in mobile rich text', () => {
    const originalMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia')

    beforeEach(() => {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        value: jest.fn((query: string) => ({ matches: query === '(pointer: coarse)' }))
      })
    })

    afterEach(() => {
      if (originalMatchMedia === undefined) Reflect.deleteProperty(window, 'matchMedia')
      else Object.defineProperty(window, 'matchMedia', originalMatchMedia)
    })

    function insertParagraph (init: InputEventInit = {}): boolean {
      return !editor.view.dom.dispatchEvent(
        new InputEvent('beforeinput', { inputType: 'insertParagraph', bubbles: true, cancelable: true, ...init })
      )
    }

    it('inserts a hard break and then starts a new paragraph', () => {
      create()
      expect(insertParagraph()).toBe(true)
      expect(editor.getHTML()).toBe('<p>one<br></p>')
      expect(insertParagraph()).toBe(true)
      expect(editor.getHTML()).toBe('<p>one</p><p></p>')
      expect(submit).not.toHaveBeenCalled()
    })

    it('leaves nested content and composition to their usual handlers', () => {
      create(true, '<ul><li><p>one</p></li></ul>')
      expect(insertParagraph()).toBe(false)
      expect(editor.getHTML()).toBe('<ul><li><p>one</p></li></ul>')
      editor.commands.setContent('<p>one</p>')
      expect(insertParagraph({ isComposing: true })).toBe(false)
      expect(insertParagraph({ cancelable: false })).toBe(false)
      expect(editor.getHTML()).toBe('<p>one</p>')
    })
  })

  it('Enter creates a paragraph without submitting', () => {
    create()
    press()
    expect(submit).not.toHaveBeenCalled()
    expect(editor.getHTML()).toBe('<p>one</p><p></p>')
  })

  it('Shift+Enter inserts a hard break', () => {
    create()
    press({ shiftKey: true })
    expect(submit).not.toHaveBeenCalled()
    expect(editor.getJSON().content).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'one' }, { type: 'hardBreak' }] }
    ])
  })

  it('Ctrl+Enter submits once without changing content', () => {
    create()
    press({ ctrlKey: true })
    expect(submit).toHaveBeenCalledTimes(1)
    expect(editor.getHTML()).toBe('<p>one</p>')
  })

  it('delegated submit leaves a paragraph unchanged on Ctrl+Enter', () => {
    create(false)
    press({ ctrlKey: true })
    expect(submit).not.toHaveBeenCalled()
    expect(editor.getHTML()).toBe('<p>one</p>')
  })

  it('keeps Space available to linked text in an editor with delegated submission', () => {
    create(false, '<p><a href="https://example.com">linked text</a></p>')
    editor.commands.setTextSelection(4)
    expect(editor.isActive('link')).toBe(true)
    press({ key: ' ' })
    expect(editor.state.storedMarks).toBeNull()
    expect(editor.isActive('link')).toBe(true)
  })

  it('preserves a link when a rich-text field saves with the keyboard', () => {
    create(true, '<p><a href="https://example.com">linked text</a></p>', false)
    press({ key: ' ' })
    expect(editor.isActive('link')).toBe(true)
    editor.view.dispatch(editor.state.tr.insertText(' '))
    expect(editor.getHTML()).toContain('lin ked text</a>')
    press({ ctrlKey: true })
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it('keeps the existing link exit on Space in a message composer', () => {
    create(true, '<p><a href="https://example.com">linked text</a></p>')
    press({ key: ' ' })
    expect(editor.isActive('link')).toBe(false)
    editor.view.dispatch(editor.state.tr.insertText(' '))
    expect(editor.getHTML()).toContain('</a> <a')
  })

  it('Enter keeps code block newline behavior', () => {
    create(true, '<pre><code>one</code></pre>')
    press()
    expect(submit).not.toHaveBeenCalled()
    expect(editor.getText()).toBe('one\n')
  })

  it('composing Enter does not submit', () => {
    create()
    editor.view.dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    press({ ctrlKey: true, isComposing: true })
    expect(submit).not.toHaveBeenCalled()
  })
  it('Mod+Enter submits from a code block instead of exiting it', () => {
    create(true, '<pre><code>one</code></pre>')
    press({ ctrlKey: true })
    expect(submit).toHaveBeenCalledTimes(1)
    expect(editor.getHTML()).toBe('<pre><code>one</code></pre>')
  })
  it('delegated Mod+Enter requests the nearest save owner without exiting code', () => {
    create(false, '<pre><code>one</code></pre>')
    const outer = document.createElement('div')
    const inner = document.createElement('div')
    outer.append(inner)
    inner.append(editor.view.dom)
    const outerSave = jest.fn()
    const innerSave = jest.fn((event: Event) => {
      event.preventDefault()
      event.stopPropagation()
    })
    outer.addEventListener('editor-submit', outerSave)
    inner.addEventListener('editor-submit', innerSave)
    press({ ctrlKey: true })
    expect(innerSave).toHaveBeenCalledTimes(1)
    expect(outerSave).not.toHaveBeenCalled()
    expect(submit).not.toHaveBeenCalled()
    expect(editor.getHTML()).toBe('<pre><code>one</code></pre>')
  })

  it('local submission does not request an outer save', () => {
    create()
    const request = jest.fn()
    editor.view.dom.addEventListener('editor-submit', request)
    press({ ctrlKey: true })
    expect(submit).toHaveBeenCalledTimes(1)
    expect(request).not.toHaveBeenCalled()
  })

  it('Enter splits a list item instead of sending', () => {
    create(true, '<ul><li><p>one</p></li></ul>')
    editor.commands.setTextSelection(6)
    press()
    expect(submit).not.toHaveBeenCalled()
    expect(editor.getHTML()).toBe('<ul><li><p>one</p></li><li><p></p></li></ul>')
  })
  it('reports whether a form claimed the save so standalone fields can save locally', () => {
    create()
    expect(requestEditorSubmit(editor)).toBe(false)
    const owner = jest.fn((event: Event) => {
      event.preventDefault()
    })
    editor.view.dom.addEventListener('editor-submit', owner)
    expect(requestEditorSubmit(editor)).toBe(true)
    expect(owner).toHaveBeenCalledTimes(1)
  })

  describe('message composer', () => {
    let listOpen = false
    // Mention and emoji lists are plugins that claim Enter while they are open.
    const OpenList = Extension.create({
      name: 'openList',
      addProseMirrorPlugins () {
        return [new Plugin({ props: { handleKeyDown: (_view, event) => listOpen && event.key === 'Enter' } })]
      }
    })

    function compose (content = '<p>one</p>', position = 4): void {
      listOpen = false
      editor = new Editor({
        element: document.createElement('div'),
        extensions: [
          // Match production order: suggestion lists are installed after the send shortcut.
          HandleSubmitExtension.configure({ submit }),
          SendOnEnterExtension.configure({ send: submit }),
          StarterKit.configure({ hardBreak: false }),
          HardBreakExtension.configure({ sendOnEnter: true }),
          OpenList
        ],
        content
      })
      editor.commands.setTextSelection(position)
    }

    it.each([{}, { ctrlKey: true }])('sends once and leaves the draft unchanged with %o', (modifiers) => {
      compose()
      press(modifiers)
      expect(submit).toHaveBeenCalledTimes(1)
      expect(editor.getHTML()).toBe('<p>one</p>')
    })

    it('starts a new line with Shift+Enter and a hard break with Alt+Enter', () => {
      compose()
      press({ shiftKey: true })
      expect(editor.getHTML()).toBe('<p>one</p><p></p>')
      compose()
      press({ altKey: true })
      expect(editor.getHTML()).toBe('<p>one<br></p>')
      expect(submit).not.toHaveBeenCalled()
    })

    it('starts a new list item with Shift+Enter', () => {
      compose('<ul><li><p>one</p></li></ul>', 6)
      press({ shiftKey: true })
      expect(editor.getHTML()).toBe('<ul><li><p>one</p></li><li><p></p></li></ul>')
      expect(submit).not.toHaveBeenCalled()
    })

    it('starts a new code line with Shift+Enter', () => {
      compose('<pre><code>one</code></pre>')
      press({ shiftKey: true })
      expect(editor.getText()).toBe('one\n')
      expect(submit).not.toHaveBeenCalled()
    })

    it.each([{}, { ctrlKey: true }])('leaves %o Enter to an open mention or emoji list', (modifiers) => {
      compose()
      listOpen = true
      press(modifiers)
      expect(submit).not.toHaveBeenCalled()
      listOpen = false
      press(modifiers)
      expect(submit).toHaveBeenCalledTimes(1)
    })

    it('does not send while an input method is composing', () => {
      compose()
      editor.view.dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
      press({ isComposing: true })
      expect(submit).not.toHaveBeenCalled()
      expect(editor.getHTML()).toBe('<p>one</p>')
    })
  })
})
