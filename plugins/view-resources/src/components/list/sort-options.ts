// SPDX-License-Identifier: EPL-2.0

import core, {
  SortingOrder,
  type Class,
  type Doc,
  type FindOptions,
  type Hierarchy,
  type Ref,
  type RefTo,
  type SortingRules,
  type Status,
  type StatusCategory
} from '@hcengineering/core'

/** Model data used to rank statuses in workflow order. */
export interface StatusSortModel {
  statuses: Status[]
  categories: Array<Pick<StatusCategory, '_id' | 'order'>>
  workflows: Array<ReadonlyArray<Ref<Status>>>
}

interface StatusRankKey {
  status: Status
  category: number
  position: number
}

function compareRankKeys (a: StatusRankKey, b: StatusRankKey): number {
  if (a.category !== b.category) return a.category < b.category ? -1 : 1
  if (a.position !== b.position) return a.position < b.position ? -1 : 1
  if (a.status.name !== b.status.name) return a.status.name < b.status.name ? -1 : 1
  if (a.status._id !== b.status._id) return a.status._id < b.status._id ? -1 : 1
  return 0
}

/**
 * Ranks statuses of a status class in workflow order.
 *
 * Lists can span several projects and task types whose workflows differ, so the rank is
 * deterministic: status category order first, then the lowest position of the status in
 * any workflow, then the status name and finally the status id. Statuses without a
 * category, or outside every workflow, sort after the others at that level.
 */
export function getStatusWorkflowRanking (
  hierarchy: Hierarchy,
  statusClass: Ref<Class<Status>>,
  model: StatusSortModel
): Array<Ref<Status>> {
  const categoryOrder = new Map(model.categories.map((it) => [it._id, it.order]))
  const positions = new Map<Ref<Status>, number>()
  for (const workflow of model.workflows) {
    workflow.forEach((status, index) => {
      positions.set(status, Math.min(index, positions.get(status) ?? index))
    })
  }
  const seen = new Set<Ref<Status>>()
  const keys: StatusRankKey[] = []
  for (const status of model.statuses) {
    if (seen.has(status._id) || !hierarchy.isDerived(status._class, statusClass)) continue
    seen.add(status._id)
    keys.push({
      status,
      category: (status.category !== undefined ? categoryOrder.get(status.category) : undefined) ?? Infinity,
      position: positions.get(status._id) ?? Infinity
    })
  }
  return keys.sort(compareRankKeys).map((it) => it.status._id)
}

/**
 * Resolves the status order of a list row query into sorting rules on the status id, so the
 * database applies the workflow order before the page limit without joining model data.
 */
export function getListSortOptions<T extends Doc> (
  hierarchy: Hierarchy,
  _class: Ref<Class<T>>,
  options: FindOptions<T>,
  model?: StatusSortModel
): FindOptions<T> {
  const direction = options.sort?.status
  if (model === undefined || (direction !== SortingOrder.Ascending && direction !== SortingOrder.Descending)) {
    return options
  }
  const attribute = hierarchy.findAttribute(_class, 'status')
  if (attribute?.type._class !== core.class.RefTo) return options
  const statusClass = (attribute.type as RefTo<Status>).to
  if (!hierarchy.isDerived(statusClass, core.class.Status)) return options

  const ranking = getStatusWorkflowRanking(hierarchy, statusClass, model)
  if (ranking.length === 0) return options

  const rules: SortingRules<Ref<Status>> = {
    order: direction,
    cases: ranking.map((query, index) => ({ query, index })),
    default: ranking.length
  }
  return { ...options, sort: { ...options.sort, status: rules } } as unknown as FindOptions<T>
}
