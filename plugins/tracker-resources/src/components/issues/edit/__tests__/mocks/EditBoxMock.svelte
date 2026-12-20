<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let value: string = ''
  export let focusIndex: number | undefined = undefined
  export let disabled: boolean = false
  export let placeholder: string | undefined = undefined
  export let format: string | undefined = undefined
  export let kind: string | undefined = undefined
</script>

<input class="titleBox" bind:value {disabled} {placeholder} />
