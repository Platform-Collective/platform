<!-- SPDX-License-Identifier: EPL-2.0 -->
<script>
  import AttachmentStyledBox from '../src/components/AttachmentStyledBox.svelte'

  export let objectId
  export let space
  export let issueClass
  export let retainDraftUploads = false

  let box
  let files = []

  export function editor() {
    return box
  }
</script>

<AttachmentStyledBox
  bind:this={box}
  {objectId}
  {space}
  _class={issueClass}
  shouldSaveDraft
  deferAttachmentCompletion
  {retainDraftUploads}
  enableAttachments={false}
  on:attachments={({ detail }) => {
    files = detail.size > 0 ? Array.from(detail.values.values()) : []
  }}
/>

{#each files as file (file._id)}
  <button type="button" on:click={() => box.removeAttachmentById(file._id)}>{file.name}</button>
{/each}
