import { Extension, type Editor, type KeyboardShortcutCommand } from '@tiptap/core'

/** True when the closest surrounding form claimed a save request. */
export function requestEditorSubmit (editor: Editor): boolean {
  return !editor.view.dom.dispatchEvent(new Event('editor-submit', { bubbles: true, cancelable: true }))
}

export interface HandleSubmitExtensionOptions {
  submit?: () => void
  breakLinkOnSpace?: boolean
}

export const HandleSubmitExtension = Extension.create<HandleSubmitExtensionOptions>({
  name: 'handleSubmit',
  // Mod+Enter must win over code-block/base exitCode; plain Enter stays with the editor.
  priority: 101,
  addKeyboardShortcuts () {
    const shortcuts: Record<string, KeyboardShortcutCommand> = {
      'Mod-Enter': () => {
        if (this.options.submit === undefined) return requestEditorSubmit(this.editor)
        this.options.submit()
        return true
      }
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
