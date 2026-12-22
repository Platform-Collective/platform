<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let content: string
  export let attachFile: ((file: File) => Promise<unknown>) | undefined = undefined

  function attach(event: Event): void {
    const { file, complete } = (event as CustomEvent<{ file: File, complete: (result: Promise<unknown>) => void }>)
      .detail
    complete(attachFile?.(file) ?? Promise.resolve())
  }

  export function removeAttachment(): void {}
</script>

<div data-testid="attachment-editor" on:fixture-attach={attach}>{content}<slot name="actions" /></div>
