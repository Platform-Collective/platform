// SPDX-License-Identifier: EPL-2.0
import { readable } from 'svelte/store'

export function localDayStart (): number {
  return new Date().setHours(0, 0, 0, 0)
}

/** Share a local midnight timer between mounted due date presenters. */
export const localDay = readable<number | undefined>(undefined, (set) => {
  if (typeof document === 'undefined') return

  let timer: ReturnType<typeof setTimeout>

  function refresh (): void {
    clearTimeout(timer)
    const now = new Date()
    const nextDay = new Date(now).setHours(24, 0, 0, 0)
    set(now.setHours(0, 0, 0, 0))
    timer = setTimeout(refresh, nextDay - Date.now())
  }

  refresh()
  document.addEventListener('visibilitychange', refresh)
  return () => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', refresh)
  }
})
