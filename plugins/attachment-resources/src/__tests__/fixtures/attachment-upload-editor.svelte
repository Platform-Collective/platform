<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let content: string
  export let attachFile: ((file: File) => Promise<unknown>) | undefined = undefined

  function attach(event: Event): void {
    const { file, complete } = (event as CustomEvent<{ file: File, complete: (result: Promise<unknown>) => void }>)
      .detail
    complete(attachFile?.(file) ?? Promise.resolve())
  }

  function receiveAttachment(node: HTMLElement): { destroy: () => void } {
    node.addEventListener('fixture-attach', attach)
    return {
      destroy: () => {
        node.removeEventListener('fixture-attach', attach)
      }
    }
  }

  export function removeAttachment(): void {}
</script>

<div data-testid="attachment-editor" use:receiveAttachment>{content}<slot name="actions" /></div>
