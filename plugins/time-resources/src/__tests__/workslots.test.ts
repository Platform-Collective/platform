/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { shouldCreateWorkslot } from '../components/workslots'

describe('Workslots Shift+Enter shortcut', () => {
  function event (target: EventTarget, init: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
      ...init
    })
    target.dispatchEvent(event)
    return event
  }

  it('keeps the global shortcut outside editable fields', () => {
    expect(shouldCreateWorkslot(event(document.body), true)).toBe(true)
    expect(shouldCreateWorkslot(event(document.body), false)).toBe(false)
  })

  it('does not create a slot from editable targets', () => {
    const container = document.createElement('div')
    const input = document.createElement('input')
    const textarea = document.createElement('textarea')
    const editor = document.createElement('div')
    const child = document.createElement('span')
    editor.setAttribute('contenteditable', 'true')
    editor.append(child)
    container.append(input, textarea, editor)
    document.body.append(container)
    try {
      for (const target of [input, textarea, editor, child]) {
        const keyboardEvent = event(target)
        expect(keyboardEvent.target).toBe(target)
        expect(target.closest('input, textarea, [contenteditable]:not([contenteditable="false"])')).not.toBeNull()
        expect(shouldCreateWorkslot(keyboardEvent, true)).toBe(false)
      }
    } finally {
      container.remove()
    }
  })

  it('respects handled events and IME composition', () => {
    const handled = event(document.body)
    handled.preventDefault()
    expect(handled.defaultPrevented).toBe(true)
    expect(shouldCreateWorkslot(handled, true)).toBe(false)
    const composing = event(document.body, { isComposing: true })
    expect(composing.isComposing).toBe(true)
    expect(shouldCreateWorkslot(composing, true)).toBe(false)
  })
})
