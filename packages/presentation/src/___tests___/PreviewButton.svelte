<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  // Minimal stand-in for the general ui Button: a real focusable button that forwards clicks.
  export let icon: string | undefined = undefined
  export let disabled: boolean = false
</script>

<button type="button" data-icon={icon} {disabled} on:click><slot /></button>
