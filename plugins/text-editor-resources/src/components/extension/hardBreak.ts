import { isMobileInput } from '@hcengineering/ui'
import HardBreak, { type HardBreakOptions as HardBreakOptionsBase } from '@tiptap/extension-hard-break'
import { Plugin } from '@tiptap/pm/state'

export interface HardBreakOptions extends HardBreakOptionsBase {
  /** Enter and Shift+Enter belong to the message composer, so only Alt+Enter inserts a hard break. */
  sendOnEnter?: boolean
}

// Mod+Enter belongs to the submit/save owner, including editors with submit disabled.
export const HardBreakExtension = HardBreak.extend<HardBreakOptions>({
  addProseMirrorPlugins () {
    if (this.options.sendOnEnter === true) return []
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
      [this.options.sendOnEnter === true ? 'Alt-Enter' : 'Shift-Enter']: () => this.editor.commands.setHardBreak()
    }
  }
})
