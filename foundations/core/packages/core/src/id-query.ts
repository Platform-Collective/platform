// SPDX-License-Identifier: EPL-2.0

import type { Doc, Ref } from './classes'
import type { DocumentQuery, QuerySelector } from './storage'

interface NormalizedIdQuery<T extends Doc> {
  query: DocumentQuery<T>
  empty: boolean
  /** The ID constraint carries no value. Servers may ignore it and match the whole class. */
  unrestricted: boolean
}

/** Normalize legacy ID selectors and identify queries that cannot match a document.
 * @public
 */
export function normalizeIdQuery<T extends Doc> (query: DocumentQuery<T>): NormalizedIdQuery<T> {
  if (!('_id' in query)) return { query, empty: false, unrestricted: false }
  const id: unknown = query._id
  if (id === undefined) return { query, empty: false, unrestricted: true }
  if (id === null) return { query, empty: true, unrestricted: false }
  if (typeof id !== 'object') return { query, empty: false, unrestricted: false }

  const selector: QuerySelector<Ref<T>> = Array.isArray(id) ? { $in: id as Array<Ref<T>> } : id
  // `{ $in: undefined }` reaches the server as `{}` once it is serialized.
  if (!Array.isArray(id) && (Object.keys(selector).length === 0 || ('$in' in selector && selector.$in === undefined))) {
    return { query, empty: false, unrestricted: true }
  }

  const normalized = { ...selector }
  let changed = Array.isArray(id)
  if ('$in' in normalized && normalized.$in == null) return { query, empty: true, unrestricted: false }
  if (Array.isArray(normalized.$in)) {
    const values = normalized.$in.filter((value) => value != null)
    if (values.length === 0) return { query, empty: true, unrestricted: false }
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
  if (!changed) return { query, empty: false, unrestricted: false }
  if (Object.keys(normalized).length === 0) {
    const rest: DocumentQuery<T> = { ...query }
    delete rest._id
    return { query: rest, empty: false, unrestricted: false }
  }
  return { query: { ...query, _id: normalized }, empty: false, unrestricted: false }
}
