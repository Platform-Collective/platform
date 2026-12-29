<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let label: string
  export let kind: string
</script>

<button data-test-retry data-kind={kind} on:click>{label}</button>
