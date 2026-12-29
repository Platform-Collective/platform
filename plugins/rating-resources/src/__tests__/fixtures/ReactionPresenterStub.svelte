<!-- SPDX-License-Identifier: EPL-2.0 -->
<!-- Exposes what the editor passes to a reaction, without the emoji and tooltip rendering. -->
<script lang="ts">
  export let emoji: string = ''
  export let selected: boolean = false
  export let socialIds: string[] = []
</script>

<button data-emoji={emoji} data-selected={selected} data-authors={socialIds.join(',')} on:click />
