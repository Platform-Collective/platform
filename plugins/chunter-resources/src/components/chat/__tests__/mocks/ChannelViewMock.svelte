<!--
// SPDX-License-Identifier: EPL-2.0
-->
<script lang="ts">
  export let object: { _id: string }
  export let context: unknown = undefined
</script>

<div class="channelViewMock" data-context={context}>{object._id}</div>
