<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  export let value: { _id: string }
  export let isHighlighted: boolean = false
</script>

<div class="activityMessage" id={value._id} class:highlighted={isHighlighted}>{value._id}</div>
