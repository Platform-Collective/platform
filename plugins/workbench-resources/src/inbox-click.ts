// SPDX-License-Identifier: EPL-2.0
import { type Location, navigate } from '@hcengineering/ui'

interface InboxNavigationState {
  isInbox: boolean
  navigatorCollapsed: boolean
  location: Location
}

export function createInboxClickHandler (
  getState: () => InboxNavigationState,
  toggleNav: () => Promise<void>
): (event: MouseEvent) => void {
  let lastLoc: Location | undefined
  return (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const { isInbox, navigatorCollapsed, location } = getState()
    if (isInbox && navigatorCollapsed) {
      void toggleNav()
    } else if (isInbox && lastLoc !== undefined) {
      event.preventDefault()
      event.stopPropagation()
      navigate(lastLoc)
      lastLoc = undefined
    } else {
      lastLoc = location
    }
  }
}
