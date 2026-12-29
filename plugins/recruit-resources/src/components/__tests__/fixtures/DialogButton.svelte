<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let id: string | undefined = undefined
  export let label: string | undefined = undefined
  export let disabled = false
  export let loading = false
</script>

<button type="button" {id} disabled={disabled || loading} on:click>{label}</button>
