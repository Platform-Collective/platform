<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import actionRequest, { ActionRequestStatus, type ActionRequest } from '@hcengineering/action-request'
  import type { IntlString } from '@hcengineering/platform'
  import { Label } from '@hcengineering/ui'

  export let value: ActionRequest

  const statusLabels: Record<ActionRequestStatus, IntlString> = {
    [ActionRequestStatus.Pending]: actionRequest.string.Pending,
    [ActionRequestStatus.Responded]: actionRequest.string.Responded,
    [ActionRequestStatus.Completed]: actionRequest.string.Completed,
    [ActionRequestStatus.Cancelled]: actionRequest.string.Cancelled
  }
</script>

<Label label={statusLabels[value.status]} />
