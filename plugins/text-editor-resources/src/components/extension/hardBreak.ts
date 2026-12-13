import { isMobileInput } from '@hcengineering/ui'
import HardBreak from '@tiptap/extension-hard-break'
import { Plugin } from '@tiptap/pm/state'

// Keep line breaks identical in compact composers and full document editors.
// Mod+Enter belongs to the submit/save owner, including editors with submit disabled.
export const HardBreakExtension = HardBreak.extend({
  addProseMirrorPlugins () {
    return [
      new Plugin({
        props: {
          handleDOMEvents: {
            // Use beforeinput so soft keyboards that bypass keydown can insert a line break.
            beforeinput: (view, event) => {
              if (
                event.inputType !== 'insertParagraph' ||
                !event.cancelable ||
                event.defaultPrevented ||
                event.isComposing ||
                view.composing ||
                !view.editable ||
                !isMobileInput(view.dom.ownerDocument.defaultView ?? undefined)
              ) {
                return false
              }

              const { $from, from } = view.state.selection
              if ($from.depth !== 1 || $from.parent.type !== view.state.schema.nodes.paragraph) return false

              const handled =
                $from.nodeBefore?.type === view.state.schema.nodes.hardBreak
                  ? this.editor
                      .chain()
                      .deleteRange({ from: from - 1, to: from })
                      .splitBlock()
                      .run()
                  : this.editor.commands.setHardBreak()
              if (handled) event.preventDefault()
              return handled
            }
          }
        }
      })
    ]
  },
  addKeyboardShortcuts () {
    return {
      'Shift-Enter': () => this.editor.commands.setHardBreak()
    }
  }
})
