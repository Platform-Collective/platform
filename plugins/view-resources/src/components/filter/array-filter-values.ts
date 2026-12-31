// SPDX-License-Identifier: EPL-2.0

/** Keep the raw values for selected groups even when the next search hides those groups. */
export function clearArrayFilterOptions (options: Map<unknown, Set<unknown>>, selected: Set<unknown>): void {
  for (const key of options.keys()) {
    if (!selected.has(key)) options.delete(key)
  }
}
