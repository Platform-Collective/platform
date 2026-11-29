import HardBreak from '@tiptap/extension-hard-break'

// Keep line breaks identical in compact composers and full document editors.
// Mod+Enter belongs to the submit/save owner, including editors with submit disabled.
export const HardBreakExtension = HardBreak.extend({
  addKeyboardShortcuts () {
    return {
      'Shift-Enter': () => this.editor.commands.setHardBreak()
    }
  }
})
