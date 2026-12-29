<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let value = ''
  export let placeholder: string | undefined = undefined
  export let baseClass: string | undefined = undefined
</script>

<input {placeholder} data-class={baseClass} bind:value on:input />
