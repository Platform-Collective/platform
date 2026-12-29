<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { DisplayActivityMessage } from '@hcengineering/activity'

  export let value: DisplayActivityMessage
</script>

<div class="activityMessage" id={value._id}>{value._id}</div>
