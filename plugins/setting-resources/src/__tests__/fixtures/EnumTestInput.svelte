<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let label: string = ''
  export let value: string = ''
</script>

<input aria-label={label} bind:value on:keydown on:input on:blur on:change />
