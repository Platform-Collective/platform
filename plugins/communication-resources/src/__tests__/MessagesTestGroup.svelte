<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Message } from '@hcengineering/communication-types'

  import { mergeActivityMessages } from '../activity'

  export let messages: Message[]
  export let separatorDiv: HTMLDivElement | undefined | null = undefined
  export let customObserver: (node: HTMLDivElement) => { destroy: () => void } = () => ({ destroy: () => {} })
</script>

<div class="messages-group" use:customObserver>
  <div bind:this={separatorDiv} />
  {#each mergeActivityMessages(messages) as message (message.id)}
    <div class="message" id={message.id}>{message.content}</div>
  {/each}
</div>
