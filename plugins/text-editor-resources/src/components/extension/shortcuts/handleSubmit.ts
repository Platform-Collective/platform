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
  // Keep the default priority. It wins over the base exitCode shortcut, while open mention and emoji lists
  // still see the key first.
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
              // Offer the key to all handlers in their usual order, so an open mention or emoji list comes first.
              // The keymap knows Command only on a Mac.
              const handled =
                view.someProp('handleKeyDown', (handle) => handle(view, event)) === true ||
                (event.metaKey && submitEditor(this.editor, this.options.submit))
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

export interface SendOnEnterExtensionOptions {
  send?: () => void
}

/** Enter sends and Shift+Enter starts a new line in chat, reply and comment composers. */
export const SendOnEnterExtension = Extension.create<SendOnEnterExtensionOptions>({
  name: 'sendOnEnter',
  // Keep the default priority, see handleSubmit.
  addKeyboardShortcuts () {
    return {
      Enter: () => {
        if (this.options.send === undefined) return false
        this.options.send()
        return true
      },
      'Shift-Enter': () => {
        if (!this.editor.commands.splitListItem('listItem')) {
          this.editor.commands.first(({ commands }) => [
            () => commands.newlineInCode(),
            () => commands.createParagraphNear(),
            () => commands.liftEmptyBlock(),
            () => commands.splitBlock()
          ])
        }
        return true
      }
    }
  }
})
