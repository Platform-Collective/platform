<!--
// SPDX-License-Identifier: EPL-2.0
-->
<script lang="ts">
  import { chatSpy, type MockDoc } from './chatSpy'

  export let object: MockDoc
  export let context: unknown = undefined
</script>

<div class="channelViewMock" data-context={context}>{object._id}</div>
<div class="titleMock">{object.title ?? ''}</div>
{#key object._id}
  <input class="composerMock" />
  <button class="sendMock" on:click={() => chatSpy.sent.push(object._id)} />
{/key}
