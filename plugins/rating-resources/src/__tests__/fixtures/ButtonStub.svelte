<!-- SPDX-License-Identifier: EPL-2.0 -->
<!-- Forwards clicks and exposes the icon of the star button. -->
<script lang="ts">
  export let icon: string = ''
</script>

<button data-icon={icon} on:click />
