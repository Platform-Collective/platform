// SPDX-License-Identifier: EPL-2.0

export function shouldCreateWorkslot (event: KeyboardEvent, shortcuts: boolean): boolean {
  if (!shortcuts || event.defaultPrevented || event.isComposing || event.keyCode === 229) return false
  if (!event.shiftKey || event.key !== 'Enter') return false
  const target = event.target as Element | null
  if (target === null || typeof target.closest !== 'function') return true
  return target.closest('input, textarea, [contenteditable]:not([contenteditable="false"])') === null
}
