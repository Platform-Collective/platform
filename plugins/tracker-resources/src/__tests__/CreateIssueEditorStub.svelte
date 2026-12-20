<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let content = ''

  export function focus(): void {}
  export function isFocused(): boolean {
    return false
  }
  export function isEditable(): boolean {
    return true
  }
  export function setEditable(): void {}
  export function setContent(value: string): void {
    content = value
  }
  export function submit(): void {}
  export function removeAttachment(): void {}
</script>

<div
  data-testid="description-editor"
  role="textbox"
  aria-label="Description"
  tabindex="0"
  contenteditable
  bind:textContent={content}
></div>
