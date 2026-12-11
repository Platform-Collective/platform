// SPDX-License-Identifier: EPL-2.0

/**
 * Checks whether a mouse click on a link is the usual "open in a new tab" gesture:
 * Ctrl/Cmd + left click or a middle click.
 *
 * Shift/Alt combinations are excluded. Callers retain their existing handling:
 * NavLink leaves Ctrl/Cmd+Shift/Alt and Shift/Alt+middle to the native default,
 * while Shift-only/Alt-only left clicks still follow ordinary in-app navigation.
 */
export function isNewTabClick (e: Pick<MouseEvent, 'button' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>): boolean {
  if (e.shiftKey || e.altKey) return false
  if (e.button === 1) return true
  return e.button === 0 && (e.ctrlKey || e.metaKey)
}
