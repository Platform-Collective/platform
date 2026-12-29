<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import presentation from '@hcengineering/presentation'
  import { Button, Label } from '@hcengineering/ui'
  import { createEventDispatcher, onMount } from 'svelte'

  import plugin from '../plugin'

  export let text: string

  /** The value is true if the text is not needed any more. */
  const dispatch = createEventDispatcher<{ close: boolean }>()
  let field: HTMLTextAreaElement
  let copyFailed = false

  onMount(() => {
    field.focus()
  })

  async function writeToClipboard(): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Not available without a secure connection or permission.
      field.focus()
      field.select()
      return document.execCommand('copy')
    }
  }

  async function copy(): Promise<void> {
    copyFailed = !(await writeToClipboard().catch(() => false))
    if (!copyFailed) dispatch('close', true)
  }
</script>

<div class="unsaved-text" role="dialog" aria-modal="true" aria-labelledby="unsaved-text-title">
  <div id="unsaved-text-title" class="fs-title mb-4"><Label label={plugin.string.ClosedTextNotSaved} /></div>
  <div class="mb-4"><Label label={plugin.string.ClosedTextNotSavedMessage} /></div>
  <textarea class="mb-4" readonly rows="8" aria-labelledby="unsaved-text-title" value={text} bind:this={field} />
  {#if copyFailed}
    <div class="error mb-4" role="alert"><Label label={plugin.string.CopyTextFailed} /></div>
  {/if}
  <div class="footer">
    <Button label={presentation.string.Copy} size="large" kind="primary" on:click={copy} />
    <Button
      label={plugin.string.DiscardText}
      size="large"
      kind="dangerous"
      on:click={() => {
        dispatch('close', true)
      }}
    />
    <Button
      label={presentation.string.Cancel}
      size="large"
      on:click={() => {
        dispatch('close', false)
      }}
    />
  </div>
</div>

<style lang="scss">
  .unsaved-text {
    display: flex;
    flex-direction: column;
    padding: 1.75rem;
    width: 32rem;
    max-width: calc(100vw - 2rem);
    color: var(--theme-content-color);
    background: var(--theme-popup-color);
    border-radius: 0.5rem;
    box-shadow: var(--theme-popup-shadow);
  }
  textarea {
    padding: 0.5rem;
    resize: vertical;
    user-select: text;
    color: var(--theme-caption-color);
    background-color: var(--theme-bg-color);
    border: 1px solid var(--theme-divider-color);
    border-radius: 0.25rem;
  }
  .error {
    color: var(--theme-error-color);
  }
  .footer {
    display: flex;
    flex-flow: row-reverse wrap;
    gap: 0.5rem;
  }
</style>
