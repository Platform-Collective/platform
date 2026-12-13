// SPDX-License-Identifier: EPL-2.0
import { Analytics } from '@hcengineering/analytics'
import { setPlatformStatus, unknownError } from '@hcengineering/platform'
import { tick } from 'svelte'

function insertBreak (input: HTMLTextAreaElement, event: Event, text: string): void {
  if (input.disabled || input.readOnly || !event.cancelable || event.defaultPrevented) return
  event.preventDefault()
  event.stopImmediatePropagation()
  const remaining =
    input.maxLength < 0 ? Infinity : input.maxLength - input.value.length + input.selectionEnd - input.selectionStart
  if (remaining < text.length) return
  // Browser editing commands preserve the native undo/redo transaction. setRangeText
  // alone cannot do that. Keep a fallback for DOMs without editing-command support.
  if (input.ownerDocument.activeElement === input && input.ownerDocument.execCommand?.('insertText', false, text)) {
    return
  }
  input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end')
  // Update the normal binding, input callbacks and auto-sizing through one event.
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

const editedFields = new WeakSet<HTMLTextAreaElement>()

/** Track native input since the last published change. */
export function trackMultilineChange (input: HTMLTextAreaElement): { destroy: () => void } {
  const edit = (): void => {
    editedFields.add(input)
  }
  const publish = (): void => {
    editedFields.delete(input)
  }
  input.addEventListener('input', edit)
  input.addEventListener('change', publish)
  return {
    destroy: () => {
      publish()
      input.removeEventListener('input', edit)
      input.removeEventListener('change', publish)
    }
  }
}

/** Keep IME confirmation away from forwarded save and navigation handlers. */
export function guardMultilineComposition (event: KeyboardEvent, composing = false): boolean {
  if (event.key === 'Enter' && (event.isComposing || composing || event.keyCode === 229)) {
    event.stopImmediatePropagation()
    return true
  }
  return false
}

/** Run after forwarded field handlers so they can reserve Enter before paragraph insertion. */
export function multilineKeydown (event: KeyboardEvent, composing = false): void {
  if (event.key !== 'Enter' || guardMultilineComposition(event, composing)) return
  if (isSubmitKey(event)) {
    const input = event.currentTarget as HTMLTextAreaElement
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!input.disabled && !input.readOnly) {
      // Publish user edits before a form reads its current state.
      if (editedFields.has(input)) {
        input.dispatchEvent(new Event('change', { bubbles: true }))
      }
      void tick().then(() => {
        if (input.isConnected) input.dispatchEvent(new Event('editor-submit', { bubbles: true, cancelable: true }))
      })
    }
    return
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return
  insertBreak(event.currentTarget as HTMLTextAreaElement, event, event.shiftKey ? '\n' : '\n\n')
}

/** Soft keyboards can send beforeinput without any keydown. */
export function multilineBeforeInput (event: InputEvent, composing = false): void {
  if (event.isComposing || composing) return
  if (event.inputType === 'insertLineBreak') {
    insertBreak(event.currentTarget as HTMLTextAreaElement, event, '\n')
  } else if (event.inputType === 'insertParagraph') {
    insertBreak(event.currentTarget as HTMLTextAreaElement, event, '\n\n')
  }
}

/** The native save owners share modifier and composition rules. */
export function isSubmitKey (event: KeyboardEvent): boolean {
  return (
    !event.defaultPrevented &&
    !event.isComposing &&
    event.keyCode !== 229 &&
    event.key === 'Enter' &&
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey
  )
}

/** Svelte action for the closest owner of a delegated or native multiline save. */
export function onEditorSubmit (
  node: HTMLElement,
  submit: (() => void | Promise<void>) | undefined,
  nativeKeydown = true
): { update: (submit: (() => void | Promise<void>) | undefined) => void, destroy: () => void } {
  let action = submit
  let pending = false
  const handle = (event: Event): void => {
    if (event.defaultPrevented || action === undefined) return
    event.preventDefault()
    event.stopPropagation()
    if (pending) return
    pending = true
    void execute(action).catch((error) => {
      Analytics.handleError(error)
    })
  }
  const execute = async (callback: () => void | Promise<void>): Promise<void> => {
    try {
      await callback()
    } catch (error) {
      await setPlatformStatus(unknownError(error))
    } finally {
      pending = false
    }
  }
  const keydown = (event: KeyboardEvent): void => {
    if (nativeKeydown && isSubmitKey(event)) handle(event)
  }
  node.addEventListener('editor-submit', handle)
  node.addEventListener('keydown', keydown)
  return {
    update: (submit) => {
      action = submit
    },
    destroy: () => {
      node.removeEventListener('editor-submit', handle)
      node.removeEventListener('keydown', keydown)
    }
  }
}

/** Native fields publish change bindings before emitting their save request. */
export function onMultilineSubmit (
  node: HTMLElement,
  submit: (() => void | Promise<void>) | undefined
): ReturnType<typeof onEditorSubmit> {
  return onEditorSubmit(node, submit, false)
}

/** One callback is shared by the visible button and its keyboard owner. */
export function guardSubmit (submit: () => void | Promise<void>): () => Promise<void> {
  let pending = false
  return async () => {
    if (pending) return
    pending = true
    try {
      await submit()
    } finally {
      pending = false
    }
  }
}
