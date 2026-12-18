// SPDX-License-Identifier: EPL-2.0

let mobile = false

export function setMobileInput (value: boolean): void {
  mobile = value
}

/** Use the mobile layout or the primary pointer to identify soft-keyboard input. */
export function isMobileInput (win?: Window): boolean {
  if (mobile) return true
  const currentWindow = win ?? (typeof window !== 'undefined' ? window : undefined)
  return currentWindow?.matchMedia?.('(pointer: coarse)').matches ?? false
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
