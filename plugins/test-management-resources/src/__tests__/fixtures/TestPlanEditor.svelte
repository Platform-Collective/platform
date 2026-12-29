<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let content: string

  export async function prepareAttachments(): Promise<() => void> {
    return Object.assign(() => {}, { cancelBeforeCommit: () => {}, markCommitUncertain: () => {} })
  }
</script>

<textarea aria-label="Description" bind:value={content} />
