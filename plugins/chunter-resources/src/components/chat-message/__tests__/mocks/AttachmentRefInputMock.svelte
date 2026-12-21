<!--
// SPDX-License-Identifier: EPL-2.0
-->
<script lang="ts">
  import { createEventDispatcher } from 'svelte'
  import type { ChatMessageInputData } from '../../../../chat-message-utils'
  import { inputSpy } from './inputSpy'

  export let emojiAction: any = undefined
  export let docClass: unknown = undefined
  export let _class: unknown = undefined
  // The props ChatMessageInput binds or passes; accepted so the component compiles without warnings.
  export let focusIndex: unknown = undefined
  export let attachments: unknown = undefined
  export let content: unknown = undefined
  export let docId: unknown = undefined
  export let space: unknown = undefined
  export let skipAttachmentsPreload: unknown = undefined
  export let objectId: unknown = undefined
  export let shouldSaveDraft: unknown = undefined
  export let boundary: unknown = undefined
  export let autofocus: unknown = undefined
  export let loading: unknown = undefined
  export let confirmMessage: ((data: ChatMessageInputData) => Promise<boolean>) | undefined = undefined
  export let onKeyDown: unknown = undefined

  export function removeDraft(): void {}
  export function appendMarkup(): void {}
  const dispatch = createEventDispatcher<{ message: ChatMessageInputData }>()

  export function submit(): void {
    void send()
  }

  async function send(): Promise<void> {
    const data = { message: 'edited', attachments: 1 }
    try {
      if (confirmMessage === undefined || (await confirmMessage(data))) dispatch('message', data)
    } catch {
      // The attachment input reports a rejected write without emitting a submission event.
    }
  }
  export function isEmptyDraft(): boolean {
    return true
  }

  function onClick(e: MouseEvent): void {
    emojiAction?.action(e.currentTarget, inputSpy.editorHandler)
  }

  inputSpy.mounted.push({ emojiAction, _class })
</script>

<!-- The toolbar emoji button of the real input: it runs the action it was given. -->
<button class="emojiButtonMock" on:click={onClick} />
