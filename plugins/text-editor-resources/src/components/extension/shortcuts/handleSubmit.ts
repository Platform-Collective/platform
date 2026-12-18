import { isSubmitKey } from '@hcengineering/ui'
import { Extension, type Editor, type KeyboardShortcutCommand } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'

/** True when the closest surrounding form claimed a save request. */
export function requestEditorSubmit (editor: Editor): boolean {
  return !editor.view.dom.dispatchEvent(new Event('editor-submit', { bubbles: true, cancelable: true }))
}

export interface HandleSubmitExtensionOptions {
  submit?: () => void
  breakLinkOnSpace?: boolean
}

function submitEditor (editor: Editor, submit: (() => void) | undefined): boolean {
  if (submit === undefined) return requestEditorSubmit(editor)
  submit()
  return true
}

export const HandleSubmitExtension = Extension.create<HandleSubmitExtensionOptions>({
  name: 'handleSubmit',
  // Mod+Enter must win over code-block/base exitCode; plain Enter stays with the editor.
  priority: 101,
  addProseMirrorPlugins () {
    return [
      new Plugin({
        props: {
          handleDOMEvents: {
            keydown: (view, event) => {
              if (event.key !== 'Enter' || view.composing || !view.editable) return false
              // ProseMirror skips Enter keymaps on Android Chromium.
              const agent = view.dom.ownerDocument.defaultView?.navigator.userAgent ?? ''
              if (!agent.includes('Android ') || !agent.includes('Chrome/') || !isSubmitKey(event)) return false
              const handled = submitEditor(this.editor, this.options.submit)
              if (handled) event.preventDefault()
              return handled
            }
          }
        }
      })
    ]
  },
  addKeyboardShortcuts () {
    const shortcuts: Record<string, KeyboardShortcutCommand> = {
      'Mod-Enter': () => submitEditor(this.editor, this.options.submit)
    }

    if (this.options.submit !== undefined && this.options.breakLinkOnSpace !== false) {
      shortcuts.Space = () => {
        if (this.editor.isActive('link')) this.editor.commands.toggleMark('link')
        return false
      }
    }

    return shortcuts
  }
})
