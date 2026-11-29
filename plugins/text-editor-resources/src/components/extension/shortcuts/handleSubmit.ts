import { Extension, type Editor, type KeyboardShortcutCommand } from '@tiptap/core'

/** True when the closest surrounding form claimed a save request. */
export function requestEditorSubmit (editor: Editor): boolean {
  return !editor.view.dom.dispatchEvent(new Event('editor-submit', { bubbles: true, cancelable: true }))
}

export interface HandleSubmitExtensionOptions {
  submit?: () => void
}

export const HandleSubmitExtension = Extension.create<HandleSubmitExtensionOptions>({
  name: 'handleSubmit',
  // Mod+Enter must win over code-block/base exitCode; plain Enter stays with the editor.
  priority: 101,
  addKeyboardShortcuts () {
    const shortcuts: Record<string, KeyboardShortcutCommand> = {
      Space: () => {
        if (this.editor.isActive('link')) {
          this.editor.commands.toggleMark('link')
        }
        return false
      }
    }
    const submitHandle = (): boolean => {
      if (this.options.submit !== undefined) {
        this.options.submit()
      } else {
        // A draft/form owns saving when the editor has no local send action.
        // Use a separate request: the original key is consumed by ProseMirror.
        requestEditorSubmit(this.editor)
      }
      return true
    }

    shortcuts['Mod-Enter'] = submitHandle

    return shortcuts
  }
})
