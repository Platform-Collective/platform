<!--
// SPDX-License-Identifier: EPL-2.0
-->
<script lang="ts">
  import { editorSpy } from './editorSpy'

  export let content: unknown = undefined
  const chain = {
    focus: () => chain,
    insertContent: (content: unknown) => {
      editorSpy.appendMarkup(content)
      return chain
    },
    run: () => true
  }
  export function getEditor(): { chain: () => typeof chain } {
    return { chain: () => chain }
  }
  export function insertEmoji(text: string, image?: string): void {
    editorSpy.insertEmoji(text, image)
  }
  export function insertGif(attrs: unknown): void {
    editorSpy.insertGif(attrs)
  }
  export function insertText(text: string): void {
    editorSpy.insertText(text)
  }
  export function focus(): void {
    editorSpy.focus()
  }
  export function isEditable(): boolean {
    return true
  }
  export function setEditable(editable: boolean): void {
    editorSpy.setEditable(editable)
  }
  export function setContent(): void {}
  export function clear(): void {}
  export function submit(): void {}
</script>

<div class="textEditorMock" />
