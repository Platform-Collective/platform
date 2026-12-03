// SPDX-License-Identifier: EPL-2.0
import type { Readable } from 'svelte/store'

/** An opt-in arrangement of the existing list field presenters. */
export interface CompactListLayout {
  enabled: Readable<boolean>
  primaryKey: string
  metadataKeys: string[]
}

/** Context key shared by list containers and their consumers. */
export const compactListLayoutKey = Symbol('compact-list-layout')

interface ListField {
  key: string
  displayProps?: { key?: string, grow?: boolean, optional?: boolean, suffix?: boolean, compression?: boolean }
}

/** Keep configured presenters while separating the primary field and metadata. */
export function getCompactListFields<T extends ListField> (
  model: T[],
  layout: CompactListLayout
): { primary: T | undefined, metadata: T[], extra: T[] } {
  const fields = model.filter((field) => field.displayProps?.grow !== true)
  const matches = (field: T, key: string): boolean => (field.displayProps?.key ?? field.key) === key
  const primary = fields.find((field) => matches(field, layout.primaryKey))
  const metadata = layout.metadataKeys.flatMap((key) =>
    fields.filter((field) => field !== primary && matches(field, key))
  )
  const used = new Set([primary, ...metadata])
  return { primary, metadata, extra: fields.filter((field) => !used.has(field)) }
}
