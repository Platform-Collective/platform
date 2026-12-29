<!--
// Copyright © 2023 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
-->
<script lang="ts">
  import type { ChatMessage } from '@hcengineering/chunter'
  import type { Doc } from '@hcengineering/core'
  import { draftScopeStore } from '@hcengineering/presentation'
  import ChatMessageComposer from './ChatMessageComposer.svelte'

  export let object: Doc
  export let chatMessage: ChatMessage | undefined = undefined
  export let shouldSaveDraft = true
  export let focusIndex = -1
  export let boundary: HTMLElement | undefined = undefined
  export let loading = false
  export let collection = 'comments'
  export let autofocus = false
  export let withTypingInfo = false
  export let onKeyDown: ((e: KeyboardEvent) => void) | undefined = undefined

  let composer: ChatMessageComposer | undefined

  export function submit(): void {
    composer?.submit()
  }
</script>

{#if $draftScopeStore !== undefined}
  {#key $draftScopeStore}
    {#key JSON.stringify([object._class, object._id, chatMessage?._id])}
      <ChatMessageComposer
        bind:this={composer}
        draftScope={$draftScopeStore}
        {object}
        {chatMessage}
        {shouldSaveDraft}
        {focusIndex}
        {boundary}
        bind:loading
        {collection}
        {autofocus}
        {withTypingInfo}
        {onKeyDown}
        on:focus
        on:blur
        on:submit
      />
    {/key}
  {/key}
{/if}
