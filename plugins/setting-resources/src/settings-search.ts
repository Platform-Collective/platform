// SPDX-License-Identifier: EPL-2.0

import type { IntlString } from '@hcengineering/platform'
import type { SettingsCategory } from '@hcengineering/setting'

type SearchCategory = Pick<SettingsCategory, 'label' | 'keywords'>

/** Match all query words against the localized label and option keywords. */
export function filterSettingsCategories<T extends SearchCategory> (
  categories: T[],
  query: string,
  translations: ReadonlyMap<IntlString, string>
): T[] {
  const words = normalizeSearchText(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return categories

  return categories.filter(({ label, keywords }) => {
    const text = normalizeSearchText(
      [label, ...(keywords ?? [])].map((key) => translations.get(key) ?? '').join(' ')
    )
    return words.every((word) => text.includes(word))
  })
}

function normalizeSearchText (value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}
