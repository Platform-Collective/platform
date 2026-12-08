// SPDX-License-Identifier: EPL-2.0

import core, {
  SortingOrder,
  type Class,
  type Doc,
  type FindOptions,
  type Hierarchy,
  type Ref,
  type RefTo,
  type Status,
  type StatusCategory
} from '@hcengineering/core'

/** Model data used to rank statuses in workflow order. */
export interface StatusSortModel {
  statuses: Status[]
  categories: Array<Pick<StatusCategory, '_id' | 'order'>>
  workflows: Array<ReadonlyArray<Ref<Status>>>
}

/** Resolves status-name ordering before the row query applies its page limit. */
export function getListSortOptions<T extends Doc> (
  hierarchy: Hierarchy,
  _class: Ref<Class<T>>,
  options: FindOptions<T>,
  model?: StatusSortModel
): FindOptions<T> {
  const direction = options.sort?.status
  if (direction === SortingOrder.Ascending || direction === SortingOrder.Descending) {
    const attribute = hierarchy.findAttribute(_class, 'status')
    if (attribute?.type._class === core.class.RefTo) {
      const statusClass = (attribute.type as RefTo<Doc>).to
      if (hierarchy.isDerived(statusClass, core.class.Status)) {
        return {
          ...options,
          lookup: { status: statusClass, ...options.lookup },
          sort: Object.fromEntries(
            Object.entries(options.sort ?? {}).map(([key, value]) => [
              key === 'status' ? '$lookup.status.name' : key,
              value
            ])
          )
        } as unknown as FindOptions<T>
      }
    }
  }
  return options
}
