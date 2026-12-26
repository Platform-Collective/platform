<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Message } from '@hcengineering/communication-types'

  export let message: Message
</script>

<div class="message-test-content">{message.content}</div>
