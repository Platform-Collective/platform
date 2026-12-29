<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let column: number | undefined = undefined
  export let rowGap: number | string | undefined = undefined
</script>

<div class="gridMock">
  <slot />
</div>
