// SPDX-License-Identifier: EPL-2.0
import type { Action } from 'svelte/action'

/** Move a component's element to a target while keeping its cleanup in the action lifecycle. */
export const portal: Action<HTMLElement, HTMLElement | undefined> = (element, target) => {
  const originalParent = element.parentElement
  const update = (destination: HTMLElement | undefined): void => {
    const parent = destination ?? originalParent
    if (parent !== null && element.parentElement !== parent) parent.appendChild(element)
  }
  update(target)
  return {
    update,
    destroy: () => {
      element.remove()
    }
  }
}
