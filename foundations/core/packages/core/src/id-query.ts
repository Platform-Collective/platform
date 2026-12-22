// SPDX-License-Identifier: EPL-2.0

import type { Doc, Ref } from './classes'
import type { DocumentQuery, QuerySelector } from './storage'

interface NormalizedIdQuery<T extends Doc> {
  query: DocumentQuery<T>
  empty: boolean
}

/** Normalize legacy ID selectors and identify queries that cannot match a document.
 * @public
 */
export function normalizeIdQuery<T extends Doc> (query: DocumentQuery<T>): NormalizedIdQuery<T> {
  if (!('_id' in query)) return { query, empty: false }
  const id: unknown = query._id
  if (id == null) return { query, empty: true }
  if (typeof id !== 'object') return { query, empty: false }

  const selector: QuerySelector<Ref<T>> = Array.isArray(id) ? { $in: id as Array<Ref<T>> } : id
  if (!Array.isArray(id) && Object.keys(selector).length === 0) return { query, empty: true }

  const normalized = { ...selector }
  let changed = Array.isArray(id)
  if ('$in' in normalized && normalized.$in == null) return { query, empty: true }
  if (Array.isArray(normalized.$in)) {
    const values = normalized.$in.filter((value) => value != null)
    if (values.length === 0) return { query, empty: true }
    if (values.length !== normalized.$in.length) {
      normalized.$in = values
      changed = true
    }
  }
  if ('$nin' in normalized && normalized.$nin == null) {
    delete normalized.$nin
    changed = true
  }
  if (Array.isArray(normalized.$nin)) {
    const values = normalized.$nin.filter((value) => value != null)
    if (normalized.$nin.length > 0 && values.length === 0) {
      delete normalized.$nin
      changed = true
    } else if (values.length !== normalized.$nin.length) {
      normalized.$nin = values
      changed = true
    }
  }
  if (normalized.$ne == null && '$ne' in normalized) {
    delete normalized.$ne
    changed = true
  }
  if (!changed) return { query, empty: false }
  if (Object.keys(normalized).length === 0) {
    const rest: DocumentQuery<T> = { ...query }
    delete rest._id
    return { query: rest, empty: false }
  }
  return { query: { ...query, _id: normalized }, empty: false }
}
