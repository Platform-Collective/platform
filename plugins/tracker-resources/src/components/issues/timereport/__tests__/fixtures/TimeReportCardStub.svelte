<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let canSave: boolean = false
  export let okAction: () => Promise<void>
</script>

<slot name="header" />
<slot />
<button class="save-report" disabled={!canSave} on:click={okAction}>Save</button>
<slot name="pool" />
