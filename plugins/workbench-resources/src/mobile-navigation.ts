// SPDX-License-Identifier: EPL-2.0
import {
  deferOverlayNavigation,
  getCurrentLocation,
  locationStorageKeyId,
  locationToUrl,
  navigate
} from '@hcengineering/ui'
import type { Location } from '@hcengineering/ui'
import { selectedFilterStore, setFilters } from '@hcengineering/view-resources'

function getApplicationLocation (alias: string, current: Location): Location {
  if (current.path[2] === alias) return current
  const saved = localStorage.getItem(`${locationStorageKeyId}_${alias}`)
  if (saved !== null) {
    try {
      const location: Location = JSON.parse(saved)
      if (Array.isArray(location.path) && location.path[1] === current.path[1] && location.path[2] === alias) {
        return location
      }
    } catch {
      // Ignore invalid saved locations and use the application's default route.
    }
  }
  return { path: [...current.path.slice(0, 2), alias] }
}

/** Return an application's current or last location within this workspace. */
export function applicationLocation (alias: string, current: Location = getCurrentLocation()): string {
  return locationToUrl(getApplicationLocation(alias, current))
}

/** Follow an application link through the existing navigation guards. */
export function followApplication (event: MouseEvent, alias: string): void {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
  event.preventDefault()
  const destination = getApplicationLocation(alias, getCurrentLocation())
  const follow = (): void => {
    if (getCurrentLocation().path[2] !== destination.path[2]) {
      selectedFilterStore.set(undefined)
      setFilters([])
    }
    navigate(destination)
  }
  if (!deferOverlayNavigation(follow, () => locationToUrl(getCurrentLocation()) === locationToUrl(destination))) {
    follow()
  }
}
