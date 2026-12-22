// SPDX-License-Identifier: EPL-2.0

import type { Doc, QuerySelector } from '@hcengineering/core'
import type { Filter } from '@hcengineering/view'

interface ObjectFilterQuery {
  key: Pick<Filter['key'], 'key'>
  value: Filter['value']
}

export function normalizeObjectFilterValues (values: unknown[]): unknown[] {
  return values.map((value) => value ?? undefined)
}

function objectQueryValues (filter: ObjectFilterQuery): unknown[] {
  const values: unknown[] = filter.value
  return filter.key.key === '_id' ? values.filter((value) => value != null) : values.map((value) => value ?? null)
}

export async function objectInResult (filter: ObjectFilterQuery): Promise<QuerySelector<unknown>> {
  return { $in: objectQueryValues(filter) }
}

export async function objectNinResult (filter: ObjectFilterQuery): Promise<QuerySelector<unknown>> {
  return { $nin: objectQueryValues(filter) }
}

/**
 * Whether a value is ticked in an object filter's dropdown.
 * "Not selected" (an empty value) is stored as undefined, and comes back as null
 * once the filter was saved and reloaded, so both count as the empty value.
 */
export function isObjectFilterValueSelected (value: Doc | undefined | null, values: any[]): boolean {
  if (value == null) {
    return values.some((p) => p == null)
  }
  return values.includes(value._id)
}

/**
 * Returns the filter values after ticking or unticking one value.
 */
export function toggleObjectFilterValue (
  value: Doc | undefined | null,
  values: unknown[],
  selected: boolean
): unknown[] {
  const normalized = normalizeObjectFilterValues(values)
  if (selected) {
    return normalized.filter((p) => (value != null ? p !== value._id : p !== undefined))
  }
  return [...normalized, value?._id]
}
