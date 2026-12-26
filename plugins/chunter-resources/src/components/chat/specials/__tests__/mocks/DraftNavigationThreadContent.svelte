<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { ActivityMessage } from '@hcengineering/activity'
  import ChatMessageInput from '../../../../chat-message/ChatMessageInput.svelte'

  export let message: ActivityMessage
</script>

<ChatMessageInput object={message} />
