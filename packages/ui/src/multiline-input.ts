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

interface MultilineChange {
  value: string
  edited: boolean
}

const changes = new WeakMap<HTMLTextAreaElement, MultilineChange>()

/** Observe user edits separately from bound or programmatically assigned values. */
export function trackMultilineChange (input: HTMLTextAreaElement): { destroy: () => void } {
  const state = { value: input.value, edited: false }
  const edit = (): void => { state.edited = true }
  const publish = (): void => {
    state.value = input.value
    state.edited = false
  }
  const focus = (): void => {
    if (!state.edited) publish()
  }
  changes.set(input, state)
  input.addEventListener('input', edit)
  input.addEventListener('change', publish)
  input.addEventListener('focus', focus)
  // Bindings can assign the initial value later in the mount flush.
  void tick().then(focus)
  return {
    destroy: () => {
      changes.delete(input)
      input.removeEventListener('input', edit)
      input.removeEventListener('change', publish)
      input.removeEventListener('focus', focus)
    }
  }
}

/** Install before forwarded key handlers so a paragraph cannot also submit a field. */
export function multilineKeydown (event: KeyboardEvent, composing = false): void {
  if (event.key !== 'Enter') return
  if (event.isComposing || composing || event.keyCode === 229) {
    // Preserve the IME default action, but do not forward confirmation to save owners.
    event.stopImmediatePropagation()
    return
  }
  if (isSubmitKey(event)) {
    const input = event.currentTarget as HTMLTextAreaElement
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!input.disabled && !input.readOnly) {
      // Publish user edits before a form reads its current state.
      const pending = changes.get(input)
      if (pending?.edited === true && input.value !== pending.value) {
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
  if (event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak') {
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
