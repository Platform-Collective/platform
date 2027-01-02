<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { onDestroy } from 'svelte'

  export let props: {
    drawings?: Array<{ content: string }>
    drawingEditable?: boolean
    createDrawing: (data: { content: string }) => Promise<unknown>
  }
  export let file: string
  let pending: string | undefined

  function flush(): void {
    if (pending === undefined) return
    const content = pending
    pending = undefined
    void props.createDrawing({ content })
  }

  // Like DrawingBoard, flush changes when editing ends or the preview is destroyed.
  $: if (props.drawingEditable !== true) flush()
  onDestroy(flush)
</script>

<output data-file={file}>{props.drawings?.[0]?.content ?? ''}</output>
{#if props.drawingEditable}
  <button on:click={() => (pending = file)}>Modify</button>
{/if}
