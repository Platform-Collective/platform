<!--
// SPDX-License-Identifier: EPL-2.0
-->
<script lang="ts">
  import { createEventDispatcher } from 'svelte'
  import { inputSpy } from './inputSpy'

  export let emojiAction: any = undefined
  export let docClass: unknown = undefined
  export let _class: unknown = undefined
  // The props ChatMessageInput binds or passes; accepted so the component compiles without warnings.
  export let draftScope: unknown = undefined
  export let focusIndex: unknown = undefined
  export let attachments: unknown = undefined
  export let content: string | undefined = undefined
  export let docId: unknown = undefined
  export let space: unknown = undefined
  export let skipAttachmentsPreload: unknown = undefined
  export let objectId: unknown = undefined
  export let shouldSaveDraft: unknown = undefined
  export let boundary: unknown = undefined
  export let autofocus: unknown = undefined
  export let loading: unknown = undefined
  export let onKeyDown: unknown = undefined

  export function removeDraft(): void {}
  export function appendMarkup(): void {}
  export function submit(): void {}
  export function isEmptyDraft(): boolean {
    return true
  }

  function onClick(e: MouseEvent): void {
    emojiAction?.action(e.currentTarget, inputSpy.editorHandler)
  }

  const dispatch = createEventDispatcher<{ update: { message: string, attachments: number } }>()
  function update(event: Event): void {
    content = (event.currentTarget as HTMLInputElement).value
    dispatch('update', { message: content, attachments: 0 })
  }

  inputSpy.mounted.push({ emojiAction, _class })
</script>

<!-- The toolbar emoji button of the real input: it runs the action it was given. -->
<button class="emojiButtonMock" on:click={onClick} />
<input data-draft-editor={objectId} data-scoped={draftScope !== undefined} value={content} on:input={update} />
