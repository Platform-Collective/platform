// SPDX-License-Identifier: EPL-2.0

/**
 * Employee search results: the `name` results, extended by the legacy `displayName` results only when the `name`
 * queries found nobody. This avoids one extra server query per name pattern on every keystroke.
 */
export async function withDisplayNameFallback<T> (primary: T[], fallback: () => Promise<T[]>): Promise<T[]> {
  if (primary.length > 0) return primary
  return await fallback()
}
