<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { deferred } from './activity-test-loading'
</script>

{#if !$deferred}
  <slot />
{/if}
