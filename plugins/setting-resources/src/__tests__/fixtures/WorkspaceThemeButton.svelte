<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let disabled = false
</script>

<button type="button" {disabled} data-id={$$restProps.dataId} on:click>
  <slot name="content" />
  <slot name="iconRight" />
</button>
