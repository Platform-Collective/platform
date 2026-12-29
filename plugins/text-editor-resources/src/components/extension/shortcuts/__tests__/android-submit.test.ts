/**
 * @jest-environment jsdom
 * @jest-environment-options {"userAgent":"Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36"}
 */
// SPDX-License-Identifier: EPL-2.0

import { Editor, Extension } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import { HandleSubmitExtension } from '../handleSubmit'

jest.mock('@hcengineering/ui', () => jest.requireActual('@hcengineering/ui/src/keyboard-input'))

describe('hardware Enter on Android Chromium', () => {
  let editor: Editor

  afterEach(() => {
    editor?.destroy()
  })

  function create (submit?: () => void): void {
    editor = new Editor({
      element: document.createElement('div'),
      content: '<p>Draft</p>',
      // The editor kit replaces the starter hard break, which would claim Mod+Enter.
      extensions: [StarterKit.configure({ hardBreak: false }), HandleSubmitExtension.configure({ submit })]
    })
  }

  function press (modifiers: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...modifiers })
    // ProseMirror uses this legacy field when deciding whether to skip the Android Enter keymap.
    Object.defineProperty(event, 'keyCode', { value: 13 })
    editor.view.dom.dispatchEvent(event)
    return event
  }

  it.each([{ ctrlKey: true }, { metaKey: true }])('submits exactly once with %o', (modifiers) => {
    const submit = jest.fn()
    create(submit)

    expect(press(modifiers).defaultPrevented).toBe(true)
    expect(submit).toHaveBeenCalledTimes(1)
    expect(editor.getHTML()).toBe('<p>Draft</p>')
  })

  it.each([{ ctrlKey: true }, { metaKey: true }])('lets an open suggestion list take %o first', (modifiers) => {
    let open = true
    const pick = jest.fn()
    const submit = jest.fn()
    // Mention and emoji lists are plugins that claim Enter while they are open.
    const SuggestionList = Extension.create({
      name: 'suggestionList',
      addProseMirrorPlugins () {
        return [
          new Plugin({
            props: {
              handleKeyDown: (_view, event) => {
                if (!open || event.key !== 'Enter') return false
                pick()
                return true
              }
            }
          })
        ]
      }
    })
    editor = new Editor({
      element: document.createElement('div'),
      content: '<p>Draft @jo</p>',
      extensions: [StarterKit, HandleSubmitExtension.configure({ submit }), SuggestionList]
    })

    expect(press(modifiers).defaultPrevented).toBe(true)
    expect(pick).toHaveBeenCalledTimes(1)
    expect(submit).not.toHaveBeenCalled()

    open = false
    press(modifiers)
    expect(submit).toHaveBeenCalledTimes(1)
    expect(editor.getText()).toBe('Draft @jo')
  })

  it('lets the nearest save owner claim the shortcut', () => {
    create()
    const save = jest.fn((event: Event): void => {
      event.preventDefault()
    })
    editor.view.dom.parentElement?.addEventListener('editor-submit', save)

    expect(press({ ctrlKey: true }).defaultPrevented).toBe(true)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('leaves unclaimed shortcuts available to the editor', () => {
    create()
    expect(press({ ctrlKey: true }).defaultPrevented).toBe(false)
  })

  it('leaves text entry, composition, and read-only views alone', () => {
    const submit = jest.fn()
    create(submit)
    expect(press().defaultPrevented).toBe(false)
    expect(press({ ctrlKey: true, isComposing: true }).defaultPrevented).toBe(false)
    expect(press({ ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(false)
    expect(press({ ctrlKey: true, altKey: true }).defaultPrevented).toBe(false)
    editor.setEditable(false)
    expect(press({ ctrlKey: true }).defaultPrevented).toBe(false)
    expect(submit).not.toHaveBeenCalled()
  })
})
