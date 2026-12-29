<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let label: string | undefined = undefined
  export let icon: string | undefined = undefined
</script>

<section class="sectionMock">
  <slot name="header" />
  <slot name="content" />
</section>
