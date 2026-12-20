<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let label: string | undefined = undefined
</script>

<button type="button" data-testid={label === 'Labels' || label === undefined ? 'select-label' : undefined} on:click>
  <slot name="content">{label}</slot>
</button>
