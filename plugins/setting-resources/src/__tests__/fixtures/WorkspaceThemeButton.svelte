<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let disabled = false
</script>

<button type="button" {disabled} on:click>
  <slot name="content" />
</button>
