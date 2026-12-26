<!--
// Copyright © 2020 Anticrm Platform Contributors.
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
  import { Blob, Class, Doc, Markup, Ref, Space } from '@hcengineering/core'
  import { Asset, IntlString } from '@hcengineering/platform'
  import { EmptyMarkup, isEmptyMarkup, markupToJSON, mergeKitOptions } from '@hcengineering/text'
  import textEditor, { RefAction, TextEditorHandler } from '@hcengineering/text-editor'
  import {
    AnySvelteComponent,
    Button,
    ButtonKind,
    checkAdaptiveMatching,
    deviceOptionsStore as deviceInfo,
    handler,
    IconClose,
    registerFocus
  } from '@hcengineering/ui'
  import { FocusPosition } from '@tiptap/core'
  import { EditorView } from '@tiptap/pm/view'
  import { createEventDispatcher } from 'svelte'

  import view from '@hcengineering/view'
  import TextEditor from './TextEditor.svelte'
  import { emojiRefAction, getModelRefActions, mentionRefAction } from './editor/actions'
  import Send from './icons/Send.svelte'
  import { EditorKitOptions } from '../kits/editor-kit'

  export let content: Markup = EmptyMarkup
  export let showHeader = false
  export let showActions = true
  export let showSend = true
  export let showCancel = false
  export let iconSend: Asset | AnySvelteComponent | undefined = undefined
  export let labelSend: IntlString | undefined = undefined
  export let labelCancel: IntlString | undefined = undefined
  export let kindSend: ButtonKind = 'ghost'
  export let kindCancel: ButtonKind = 'ghost'
  export let haveAttachment = false
  export let clearOnSubmit = true
  export let placeholder: IntlString | undefined = undefined
  export let extraActions: RefAction[] = []
  // Lets a consumer swap the emoji button for another picker (the chat input uses the emoji/GIF picker)
  export let emojiAction: RefAction | undefined = undefined
  export let loading: boolean = false
  export let readonly: boolean = false
  export let focusable: boolean = false
  export let noborder: boolean = false
  export let boundary: HTMLElement | undefined = undefined
  export let autofocus: FocusPosition = false
  export let onPaste: ((view: EditorView, event: ClipboardEvent) => boolean) | undefined = undefined
  export let onCancel: (() => void) | undefined = undefined
  export let docClass: Ref<Class<Doc>> | undefined = undefined
  export let objectSpace: Ref<Space> | undefined = undefined
  export let kitOptions: Partial<EditorKitOptions> = {}
  export let onKeyDown: ((view: EditorView, event: KeyboardEvent) => boolean) | undefined = undefined

  const dispatch = createEventDispatcher<{ message: Markup, update: Markup, focus: void, blur: void }>()
  const buttonSize = 'medium'

  let editor: TextEditor | undefined = undefined

  let isEmpty = true

  $: setContent(content)
  $: editor?.setEditable(!readonly)
  $: devSize = $deviceInfo.size
  $: shrinkButtons = checkAdaptiveMatching(devSize, 'sm')

  $: isEmptyContent = isEmpty || isEmptyMarkup(content)
  $: canSubmit = (haveAttachment || !isEmptyContent) && !loading

  function setContent(content: Markup): void {
    editor?.setContent(content)
  }

  let actionGeneration = 0
  // Invalidate pickers opened before the save, even if they return after it finishes.
  $: if (readonly) actionGeneration += 1

  function createActionHandler(): TextEditorHandler {
    const generation = actionGeneration
    const canRun = (): boolean => !readonly && generation === actionGeneration
    return {
      insertText: (text) => {
        if (canRun()) editor?.insertText(text)
      },
      insertGif: (attrs: { 'file-id'?: Ref<Blob>, src?: string, width?: number, height?: number, alt?: string }) => {
        if (canRun()) editor?.insertGif(attrs)
      },
      insertEmoji: (text: string, image?: Ref<Blob>) => {
        if (canRun()) editor?.insertEmoji(text, image)
      },
      insertMarkup: (markup) => {
        if (canRun()) editor?.insertMarkup(markup)
      },
      insertTemplate: (name, markup) => {
        if (canRun()) editor?.insertMarkup(markup)
      },
      insertTable(options: { rows?: number, cols?: number, withHeaderRow?: boolean }) {
        if (canRun()) editor?.insertTable(options)
      },
      insertCodeBlock: () => {
        if (canRun()) editor?.insertCodeBlock()
      },
      insertSeparatorLine: () => {
        if (canRun()) editor?.insertSeparatorLine()
      },
      insertContent: (content) => {
        if (canRun()) editor?.insertContent(content)
      },
      focus: () => {
        if (canRun()) editor?.focus()
      }
    }
  }

  let actions: RefAction[] = [mentionRefAction, emojiAction ?? emojiRefAction]
    .concat(...extraActions)
    .sort((a, b) => a.order - b.order)
  let modelActions: RefAction[] = []

  void getModelRefActions().then((actions) => {
    modelActions = actions
  })

  $: actions = [mentionRefAction, emojiAction ?? emojiRefAction]
    .concat(...extraActions)
    .concat(...modelActions)
    .sort((a, b) => a.order - b.order)

  /** Insert markup at the current editor selection. */
  export function insertMarkup(markup: Markup): void {
    editor?.insertMarkup(markup)
  }

  export function submit(): void {
    editor?.submit()
  }

  export function appendMarkup(markup: Markup): void {
    if (readonly) return
    editor?.getEditor()?.chain().focus('end').insertContent(markupToJSON(markup)).run()
  }

  function handleAction(a: RefAction, evt?: Event): void {
    if (readonly) return
    a.action(evt?.target as HTMLElement, createActionHandler())
  }

  // Focusable control with index
  let focused = false
  export let focusIndex = -1
  const { idx, focusManager } = registerFocus(focusIndex, {
    focus: () => {
      const editable: boolean = editor?.isEditable() ?? false
      if (editable) {
        focused = true
        editor?.focus()
      }
      return editable
    },
    isFocus: () => focused
  })
  const updateFocus = (): void => {
    if (focusIndex !== -1) {
      focusManager?.setFocus(idx)
    }
  }
</script>

<div class="ref-container" class:focusable class:noborder>
  {#if showHeader && $$slots.header}
    <div class="header">
      <slot name="header" />
    </div>
  {/if}
  <div class="text-input">
    <TextEditor
      bind:content
      bind:this={editor}
      {autofocus}
      {boundary}
      on:content={(ev) => {
        if (canSubmit) {
          dispatch('message', ev.detail)
          if (clearOnSubmit) {
            content = EmptyMarkup
            editor?.clear?.()
          }
        }
      }}
      on:blur={() => {
        focused = false
        dispatch('blur')
      }}
      on:focus={() => {
        focused = true
        updateFocus()
        dispatch('focus')
      }}
      {onPaste}
      {onKeyDown}
      on:update
      kitOptions={mergeKitOptions(
        {
          emoji: true,
          dropcursor: false,
          reference: {
            docClass,
            getObjectSpace: () => objectSpace,
            multipleMentions: true
          },
          hooks: {
            emptyContent: {
              onChange: (a) => (isEmpty = a)
            }
          }
        },
        kitOptions
      )}
      placeholder={placeholder ?? textEditor.string.EditorPlaceholder}
    />
  </div>
  {#if showActions || showSend}
    <div class="buttons-panel flex-between clear-mins">
      <div class="buttons-group {shrinkButtons ? 'xxsmall-gap' : 'xsmall-gap'}">
        {#if showActions}
          {#each actions as a, idx (a)}
            {#if idx !== 0 && a.order % 10 === 0}
              <div class="buttons-divider" />
            {/if}
            <Button
              disabled={readonly || a.disabled}
              icon={a.icon}
              iconProps={{ size: buttonSize }}
              kind="ghost"
              showTooltip={{ label: a.label }}
              size={buttonSize}
              noFocus
              on:click={handler(a, (a, evt) => {
                if (a.disabled !== true) {
                  handleAction(a, evt)
                }
              })}
            />
          {/each}
        {/if}
      </div>

      {#if showSend}
        <div class="buttons-group send-actions {shrinkButtons ? 'xxsmall-gap' : 'xsmall-gap'}">
          {#if showCancel}
            <Button
              {loading}
              icon={IconClose}
              iconProps={{ size: buttonSize }}
              kind={kindCancel}
              size={buttonSize}
              showTooltip={{
                label: labelCancel ?? view.string.Cancel
              }}
              on:click={onCancel}
            />
          {/if}
          <Button
            {loading}
            disabled={!canSubmit}
            icon={iconSend ?? Send}
            iconProps={{ size: buttonSize }}
            kind={kindSend}
            size={buttonSize}
            showTooltip={{
              label: labelSend ?? textEditor.string.Send
            }}
            on:click={submit}
          />
        </div>
      {/if}
    </div>
  {/if}
</div>

<style lang="scss">
  .ref-container {
    display: flex;
    flex-direction: column;
    min-height: 2.5rem;
    border: 0.0625rem solid var(--theme-refinput-border);
    border-radius: 0.375rem;

    &.focusable {
      &:focus-within {
        border-color: var(--primary-edit-border-color);
      }
    }

    &.noborder {
      border: none;
    }
  }

  .header {
    padding: 0.325rem 0.75rem;
    border-bottom: 0.0625rem solid var(--theme-refinput-border);
  }

  .text-input {
    overflow: auto;
    min-height: 2.75rem;
    padding: 0.125rem 0.75rem;
  }

  .buttons-panel {
    flex-shrink: 0;
    flex-wrap: wrap;
    gap: 0.25rem 0.5rem;
    padding: 0.325rem 0.75rem;

    .buttons-group {
      display: flex;
      flex-wrap: wrap;
      min-width: 0;
    }

    .send-actions {
      justify-content: flex-end;
      margin-inline-start: auto;
    }
  }

  @media (pointer: coarse) {
    .buttons-panel :global(button) {
      min-width: 44px;
      min-height: 44px;
    }
  }
</style>
