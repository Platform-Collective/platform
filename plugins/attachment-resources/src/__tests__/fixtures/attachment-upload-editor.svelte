<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let content: string
  export function removeAttachment(): void {}
</script>

<div>{content}<slot name="actions" /></div>
