// SPDX-License-Identifier: EPL-2.0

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
