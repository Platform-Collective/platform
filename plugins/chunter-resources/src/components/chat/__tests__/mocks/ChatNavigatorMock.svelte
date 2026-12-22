<!--
// SPDX-License-Identifier: EPL-2.0
-->
<script lang="ts">
  export let object: { _id: string } | undefined
  export let currentSpecial: { id: string } | undefined
</script>

<div class="chatNavigatorMock" data-special={currentSpecial?.id}>{object?._id ?? ''}</div>
