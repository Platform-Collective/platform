<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let content: string
</script>

<div>{content}<slot name="actions" /></div>
