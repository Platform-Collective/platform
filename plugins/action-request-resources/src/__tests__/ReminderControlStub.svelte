<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let label: string
  export let params: { count: number } | undefined = undefined
</script>

<span data-label={label}>{params?.count}</span>
