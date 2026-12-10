// SPDX-License-Identifier: EPL-2.0

import type { Class, Doc, Ref } from '@hcengineering/core'

/**
 * Model lookup used to resolve class references.
 * @public
 */
export interface ClassLookup {
  findObject: <T extends Doc>(_id: Ref<T>) => T | undefined
}

/**
 * Resolve a class reference, or an array of them (an `ArrOf(TypeRef(<class>))` attribute without an
 * array presenter), to the classes known to the model. Unknown and repeated references are skipped.
 * @public
 */
export function resolveClassRefs (
  model: ClassLookup,
  value: Ref<Class<Doc>> | Array<Ref<Class<Doc>>> | undefined | null
): Array<Class<Doc>> {
  if (value === undefined || value === null) return []
  const refs = Array.isArray(value) ? value : [value]
  const result: Array<Class<Doc>> = []
  // Each class is listed once, so callers can key rendered items by class id.
  for (const ref of Array.from(new Set(refs))) {
    const _class = model.findObject(ref)
    if (_class !== undefined) result.push(_class)
  }
  return result
}
