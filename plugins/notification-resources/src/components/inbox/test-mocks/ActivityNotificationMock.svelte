<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { DisplayActivityInboxNotification } from '@hcengineering/notification'

  export let value: DisplayActivityInboxNotification
</script>

<div class="activity-notification">Activity {value._id}</div>
