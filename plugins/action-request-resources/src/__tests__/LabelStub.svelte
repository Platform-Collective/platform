<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let label: string
  export let params: { count?: number } = {}
</script>

{label}{#if params.count !== undefined}:{params.count}{/if}
