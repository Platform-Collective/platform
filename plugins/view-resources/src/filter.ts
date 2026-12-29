import core, {
  type AnyAttribute,
  type AttachedDoc,
  type Class,
  type Collection,
  type Doc,
  type DocumentQuery,
  type FindOptions,
  type FindResult,
  type Hierarchy,
  type ObjQueryType,
  type Ref,
  type RefTo
} from '@hcengineering/core'
import { getResource } from '@hcengineering/platform'
import { createQuery, getClient, type LiveQuery } from '@hcengineering/presentation'
import { getCurrentResolvedLocation, resolvedLocationStore, type AnyComponent, type Location } from '@hcengineering/ui'
import { type Filter, type FilterMode, type FilteredView, type KeyFilter } from '@hcengineering/view'
import { get, writable } from 'svelte/store'
import { cancelFilterQuery, FilterQueryLifetime } from './filter/lifecycle'
import view from './plugin'
import { makeFilterStorageKey } from './filter-persistence'

/**
 * @public
 */
export const filterStore = writable<Filter[]>([])

/**
 * @public
 */
export const selectedFilterStore = writable<FilteredView | undefined>()

/** Filters requested by navigation are applied when the destination view is ready. */
export interface NavigationFilters {
  location: Location
  filters: Filter[]
  _class?: Ref<Class<Doc>>
}

export const navigationFilterStore = writable<NavigationFilters | undefined>()

// Whether the destination of the queued navigation filters has been shown.
let navigationTargetReached = false
let navigationOrigin: string[] = []
// A route change can reach the outgoing controller before its replacement mounts.
// Keep the applied override for every controller participating in this visit.
let activeNavigationFilters: NavigationFilters | undefined

filterStore.subscribe((filters) => {
  if (activeNavigationFilters !== undefined && filters !== activeNavigationFilters.filters) {
    activeNavigationFilters = undefined
  }
})

function isNavigationTarget (target: Location, current: Location): boolean {
  return target.path.every((segment, index) => segment === current.path[index])
}

/** Applies the queued request to all matching controllers during this destination visit. */
export function takeNavigationFilters (
  location: Location,
  _class: Ref<Class<Doc>>,
  pending: NavigationFilters | undefined = get(navigationFilterStore)
): Filter[] | undefined {
  const requested = pending ?? activeNavigationFilters
  if (requested === undefined) return undefined
  if (requested._class !== undefined && requested._class !== _class) return undefined
  if (!isNavigationTarget(requested.location, location)) return undefined
  if (pending !== undefined) {
    activeNavigationFilters = { location: { ...location, path: [...location.path] }, filters: pending.filters, _class }
    navigationFilterStore.set(undefined)
  }
  return requested.filters
}

// Drop unclaimed filters when leaving the destination or resolving a different path (e.g. a router rewrite).
// Query and fragment changes at the origin do not cancel navigation that is still pending.
resolvedLocationStore.subscribe((location) => {
  if (
    activeNavigationFilters !== undefined &&
    JSON.stringify(activeNavigationFilters.location.path) !== JSON.stringify(location.path)
  ) {
    activeNavigationFilters = undefined
  }
  const pending = get(navigationFilterStore)
  if (pending === undefined) return
  if (isNavigationTarget(pending.location, location)) {
    navigationTargetReached = true
  } else if (navigationTargetReached || JSON.stringify(location.path) !== JSON.stringify(navigationOrigin)) {
    navigationFilterStore.set(undefined)
  }
})

/**
 * Applies filters immediately, or queues them for the destination location and class.
 * Queued filters are shown once by that view and do not replace its saved draft.
 */
export function setFilters (filters: Filter[], location?: Location, _class?: Ref<Class<Doc>>): void {
  if (location !== undefined) {
    activeNavigationFilters = undefined
    navigationOrigin = [...get(resolvedLocationStore).path]
    navigationTargetReached = isNavigationTarget(location, get(resolvedLocationStore))
    navigationFilterStore.set({ location, filters: ensureUniqueFilterIndexes(filters), _class })
    return
  }
  const old = get(filterStore)
  old.forEach(disposeFilter)
  const next = ensureUniqueFilterIndexes(filters)
  for (const filter of next) FilterQueryLifetime.register([filter.index])
  filterStore.set(next)
}

/**
 * Returns the given list itself while all its indexes are unique, so that the stored list keeps the
 * identity of the one that was passed in. Only a list with duplicate indexes is copied.
 */
function ensureUniqueFilterIndexes (filters: Filter[]): Filter[] {
  const used = new Set<number>()
  let next = filters.reduce((max, filter) => Math.max(max, filter.index), 0) + 1
  let result: Filter[] | undefined
  filters.forEach((filter, i) => {
    if (!used.has(filter.index)) {
      used.add(filter.index)
      return
    }
    while (used.has(next)) next++
    used.add(next)
    result ??= [...filters]
    result[i] = withIndex(filter, next++)
  })
  return result ?? filters
}

/**
 * Copies a filter with a new index. A nested filter shares the index of its parent, which owns its
 * lifetime and subscriptions, so the whole nested chain is renumbered with it.
 */
function withIndex (filter: Filter, index: number, seen = new Set<Filter>()): Filter {
  seen.add(filter)
  const nested = filter.nested
  if (nested === undefined || seen.has(nested)) return { ...filter, index }
  return { ...filter, index, nested: withIndex(nested, index, seen) }
}

const filterEdits = new Set<(filters: Filter[], reset: boolean) => void>()

/** Subscribe to changes made by the user, excluding restores and saved-view application. */
export function onFilterEdit (listener: (filters: Filter[], reset: boolean) => void): () => void {
  filterEdits.add(listener)
  return () => {
    filterEdits.delete(listener)
  }
}

function publishFilterEdit (filters: Filter[], reset = false): void {
  filterEdits.forEach((listener) => {
    listener(filters, reset)
  })
}

/** Clear the active draft even when the displayed filters came from a saved view. */
export function clearFilters (): void {
  const filters: Filter[] = []
  setFilters(filters)
  publishFilterEdit(filters, true)
}

export function removeFilter (i: number): void {
  const old = get(filterStore)
  const removed = old[i]
  if (removed !== undefined) {
    disposeFilter(removed)
  }
  // Emit a fresh array rather than splicing in place, so reference-memo
  // consumers (and reduceCalls queue coalescing) always see a new identity.
  const filters = old.filter((_, idx) => idx !== i)
  filterStore.set(filters)
  publishFilterEdit(filters)
}

export function updateFilter (filter: Filter): void {
  const old = get(filterStore)
  const index = old.findIndex((p) => p.index === filter.index)
  if (index === -1) FilterQueryLifetime.register([filter.index])
  // Build a new array instead of mutating `old` in place.
  const filters = index === -1 ? [...old, filter] : old.map((p, idx) => (idx === index ? filter : p))
  filterStore.set(filters)
  publishFilterEdit(filters)
}

export async function arrayAllResult (filter: Filter): Promise<ObjQueryType<any>> {
  return { $all: filter.value.map((p) => p[1]).flat() }
}

export async function arrayAnyResult (filter: Filter): Promise<ObjQueryType<any>> {
  return { $in: filter.value.map((p) => p[1]).flat() }
}

export async function objectInResult (filter: Filter): Promise<ObjQueryType<any>> {
  return { $in: filter.value }
}

export async function objectNinResult (filter: Filter): Promise<ObjQueryType<any>> {
  return { $nin: filter.value }
}

export async function valueInResult (filter: Filter): Promise<ObjQueryType<any>> {
  return { $in: filter.value.map((p) => p[1]).flat() }
}

export async function valueNinResult (filter: Filter): Promise<ObjQueryType<any>> {
  return { $nin: filter.value.map((p) => p[1]).flat() }
}

export async function beforeResult (filter: Filter): Promise<ObjQueryType<any>> {
  const todayStart = new Date(filter.value[0]).setHours(0, 0, 0, 0)
  return { $lte: todayStart }
}

export async function afterResult (filter: Filter): Promise<ObjQueryType<any>> {
  const todayStart = new Date(filter.value[0]).setHours(0, 0, 0, 0)
  return { $gte: todayStart }
}

export async function containsResult (filter: Filter): Promise<ObjQueryType<any>> {
  const [value] = filter.value

  return typeof value === 'string' ? { $like: `%${value}%` } : {}
}

export async function nestedMatchResult (filter: Filter, onUpdate: () => void): Promise<ObjQueryType<any>> {
  if (filter.nested === undefined) return {}
  const result = await getRefs(filter.nested, onUpdate)
  return { $in: result }
}

export async function nestedDontMatchResult (filter: Filter, onUpdate: () => void): Promise<ObjQueryType<any>> {
  if (filter.nested === undefined) return {}
  const result = await getRefs(filter.nested, onUpdate)
  return { $nin: result }
}

export async function dateOutdated (filter: Filter): Promise<ObjQueryType<any>> {
  return { $lt: Date.now() }
}

export async function dateToday (filter: Filter): Promise<ObjQueryType<any>> {
  const todayStart = new Date().setHours(0, 0, 0, 0)
  const todayEnd = new Date().setHours(23, 59, 59, 999)
  return { $gte: todayStart, $lte: todayEnd }
}

export async function dateYesterday (filter: Filter): Promise<ObjQueryType<any>> {
  const yesterday = new Date(new Date().setDate(new Date().getDate() - 1))
  const yesterdayStart = new Date(yesterday).setHours(0, 0, 0, 0)
  const yesterdayEnd = new Date(yesterday).setHours(23, 59, 59, 999)
  return { $gte: yesterdayStart, $lte: yesterdayEnd }
}

export async function dateWeek (filter: Filter): Promise<ObjQueryType<any>> {
  const day = new Date().getDay()
  const startDayDiff = day === 0 ? 6 : day - 1
  const endDayDiff = 7 - startDayDiff
  const weekStart = new Date(new Date().setDate(new Date().getDate() - startDayDiff)).setHours(0, 0, 0, 0)
  const weekEnd = new Date(new Date().setDate(new Date().getDate() + endDayDiff)).setHours(23, 59, 59, 999)
  return { $gte: weekStart, $lte: weekEnd }
}

export async function dateNextWeek (filter: Filter): Promise<ObjQueryType<any>> {
  const day = new Date().getDay()
  const startDayDiff = day === 0 ? 6 : day - 1
  const endDayDiff = 7 - startDayDiff
  const weekStart = new Date(new Date().setDate(new Date().getDate() - startDayDiff + 7)).setHours(0, 0, 0, 0)
  const weekEnd = new Date(new Date().setDate(new Date().getDate() + endDayDiff + 7)).setHours(23, 59, 59, 999)
  return { $gte: weekStart, $lte: weekEnd }
}

export async function dateMonth (filter: Filter): Promise<ObjQueryType<any>> {
  const today = new Date()
  const lastDayOfMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0)
  const monthStart = new Date(new Date().setDate(1)).setHours(0, 0, 0, 0)
  const monthEnd = lastDayOfMonth.setHours(23, 59, 59, 999)
  return { $gte: monthStart, $lte: monthEnd }
}

export async function dateNextMonth (filter: Filter): Promise<ObjQueryType<any>> {
  const today = new Date()
  const lastDayOfMonth = new Date(today.getFullYear(), today.getMonth() + 2, 0)
  const monthStart = new Date(new Date().setMonth(new Date().getMonth() + 1, 1)).setHours(0, 0, 0, 0)
  const monthEnd = lastDayOfMonth.setHours(23, 59, 59, 999)
  return { $gte: monthStart, $lte: monthEnd }
}

export async function dateNotSpecified (filter: Filter): Promise<ObjQueryType<any>> {
  return { $exists: false }
}

export async function dateCustom (filter: Filter): Promise<ObjQueryType<any>> {
  if (filter.value.length === 1) {
    const todayStart = new Date(filter.value[0]).setHours(0, 0, 0, 0)
    const todayEnd = new Date(filter.value[0]).setHours(23, 59, 59, 999)
    return { $gte: todayStart, $lte: todayEnd }
  }
  if (filter.value.length === 2) {
    const todayStart = new Date(filter.value[0]).setHours(0, 0, 0, 0)
    const todayEnd = new Date(filter.value[1]).setHours(23, 59, 59, 999)
    return { $gte: todayStart, $lte: todayEnd }
  }
  return await dateNotSpecified(filter)
}

export const FILTER_QUERY_VALUE_SCOPE = 'value'

/**
 * @public
 */
export const FilterQuery = {
  // A nested filter shares its index with its value resolver. Keep each query
  // stage separate, but retain one owner so removing the filter cleans up all stages.
  queries: new Map<number, Map<string, LiveQuery>>(),
  results: new Map<number, Array<Ref<Doc>>>(),
  scopedResults: new Map<LiveQuery, Array<Ref<Doc>>>(),

  getLifetime (index: number): FilterQueryLifetime {
    return FilterQueryLifetime.capture(index)
  },
  getLiveQuery (index: number, scope: string = FILTER_QUERY_VALUE_SCOPE): LiveQuery {
    let queries = this.queries.get(index)
    if (queries === undefined) {
      queries = new Map()
      this.queries.set(index, queries)
    }
    const current = queries.get(scope)
    if (current !== undefined) return current
    const query = createQuery(true)
    queries.set(scope, query)
    return query
  },
  isActive (index: number, scope: string, query: LiveQuery): boolean {
    return this.queries.get(index)?.get(scope) === query
  },
  remove (index: number): void {
    cancelFilterQuery(index)
    const queries = this.queries.get(index)
    this.queries.delete(index)
    for (const query of queries?.values() ?? []) {
      query.unsubscribe()
      this.scopedResults.delete(query)
    }
    this.results.delete(index)
  }
}

export interface FilterQueryRefsOptions<T extends Doc> {
  filter: Filter
  onUpdate: () => void
  lifetime: FilterQueryLifetime
  lq: LiveQuery
  scope?: string
  _class: Ref<Class<T>>
  query: DocumentQuery<T>
  mapResults: (refs: FindResult<T>) => Array<Ref<Doc>>
  options?: FindOptions<T>
}

export async function queryFilterRefs<T extends Doc> ({
  filter,
  onUpdate,
  lifetime,
  lq,
  scope = FILTER_QUERY_VALUE_SCOPE,
  _class,
  query,
  mapResults,
  options
}: FilterQueryRefsOptions<T>): Promise<Array<Ref<Doc>>> {
  if (!lifetime.isActive() || !FilterQuery.isActive(filter.index, scope, lq)) return []
  const promise = new Promise<Array<Ref<Doc>>>((resolve) => {
    const refresh = lq.query(
      _class,
      query,
      (refs: FindResult<T>) => {
        if (!FilterQuery.isActive(filter.index, scope, lq)) {
          lq.unsubscribe()
          resolve([])
          return
        }
        const result = Array.from(new Set(mapResults(refs)))
        if (scope === FILTER_QUERY_VALUE_SCOPE) FilterQuery.results.set(filter.index, result)
        else FilterQuery.scopedResults.set(lq, result)
        resolve(result)
        onUpdate()
      },
      options
    )
    if (!refresh) {
      const cached =
        scope === FILTER_QUERY_VALUE_SCOPE ? FilterQuery.results.get(filter.index) : FilterQuery.scopedResults.get(lq)
      resolve(cached ?? [])
    }
  })
  return (await lifetime.waitFor(promise)) ?? []
}

function disposeFilter (filter: Filter): void {
  filter.onRemove?.()
  FilterQuery.remove(filter.index)
}

export async function getRefs (filter: Filter, onUpdate: () => void): Promise<Array<Ref<Doc>>> {
  const lifetime = FilterQuery.getLifetime(filter.index)
  if (!lifetime.isActive()) return []
  const scope = `refs:${filter.key._class}:${filter.key.key}`
  const lq = FilterQuery.getLiveQuery(filter.index, scope)
  const client = getClient()
  const mode = await lifetime.waitFor(client.findOne(view.class.FilterMode, { _id: filter.mode }))
  if (mode === undefined || !FilterQuery.isActive(filter.index, scope, lq)) return []
  const result = await lifetime.waitFor(getResource(mode.result))
  if (result === undefined || !FilterQuery.isActive(filter.index, scope, lq)) return []
  const newValue = await lifetime.waitFor(
    result(filter, () => {
      if (FilterQuery.isActive(filter.index, scope, lq)) onUpdate()
    })
  )
  return await queryFilterRefs({
    filter,
    onUpdate,
    lifetime,
    lq,
    scope,
    _class: filter.key._class,
    query: { [filter.key.key]: newValue },
    mapResults: (refs) => refs.map((p) => p._id)
  })
}

function buildRefFilterKey (
  hierarchy: Hierarchy,
  _class: Ref<Class<Doc>>,
  key: string,
  attribute: AnyAttribute
): KeyFilter | undefined {
  const isRef = hierarchy.isDerived(attribute.type._class, core.class.RefTo)
  if (isRef) {
    const targetClass = (attribute.type as RefTo<Doc>).to
    const filter = hierarchy.classHierarchyMixin(targetClass, view.mixin.AttributeFilter)
    if (filter?.component !== undefined) {
      return {
        _class,
        key,
        attribute,
        label: attribute.label,
        component: filter.component,
        group: filter.group
      }
    }
  }
}

export function buildFilterKey (
  hierarchy: Hierarchy,
  _class: Ref<Class<Doc>>,
  key: string,
  attribute: AnyAttribute
): KeyFilter | undefined {
  const ref = buildRefFilterKey(hierarchy, _class, key, attribute)
  if (ref != null) return ref

  const isCollection = hierarchy.isDerived(attribute.type._class, core.class.Collection)
  const targetClass = isCollection ? (attribute.type as Collection<AttachedDoc>).of : attribute.type._class
  const clazz = hierarchy.getClass(targetClass)
  const filter = hierarchy.as(clazz, view.mixin.AttributeFilter)

  if (filter.component === undefined) return undefined
  return {
    _class,
    key: isCollection ? '_id' : key,
    attribute,
    label: attribute.label,
    component: filter.component,
    group: filter.group
  }
}

interface FilterModes {
  modes: Array<Ref<FilterMode>>
  mode: Ref<FilterMode>
}

function getFilterModes (component: AnyComponent): FilterModes | undefined {
  if (component === view.component.ObjectFilter) {
    return {
      modes: [view.filter.FilterObjectIn, view.filter.FilterObjectNin],
      mode: view.filter.FilterObjectIn
    }
  }
  if (component === view.component.ValueFilter) {
    return {
      modes: [view.filter.FilterValueIn, view.filter.FilterValueNin],
      mode: view.filter.FilterValueIn
    }
  }
  if (component === view.component.TimestampFilter) {
    return {
      modes: [view.filter.FilterBefore, view.filter.FilterAfter],
      mode: view.filter.FilterBefore
    }
  }
  if (component === view.component.StringFilter) {
    return {
      modes: [view.filter.FilterContains],
      mode: view.filter.FilterContains
    }
  }
}

export function createFilter (_class: Ref<Class<Doc>>, key: string, value: any[]): Filter | undefined {
  const client = getClient()
  const hierarchy = client.getHierarchy()
  const attribute = hierarchy.getAttribute(_class, key)
  const filterKey = buildFilterKey(hierarchy, _class, key, attribute)
  if (filterKey === undefined) return

  const modes = getFilterModes(filterKey.component)
  if (modes === undefined) return
  return {
    key: filterKey,
    value,
    index: 1,
    modes: modes.modes,
    mode: modes.mode
  }
}

export function getFilterKey (
  _class: Ref<Class<Doc>> | undefined,
  location: Location = getCurrentResolvedLocation()
): string {
  return makeFilterStorageKey(location, _class)
}

/**
 * Returns a new array where the selected values have been moved to the beginning
 *
 * @export
 * @template T
 * @param {T[]} values
 * @param {(value: T) => boolean} checkIsSelected
 * @returns {readonly T[]}
 */
export function sortFilterValues<T> (values: T[], checkIsSelected: (value: T) => boolean): T[] {
  const selectedValues: T[] = []
  const notSelectedValues: T[] = []

  for (const value of values) {
    if (checkIsSelected(value)) {
      selectedValues.push(value)
    } else {
      notSelectedValues.push(value)
    }
  }

  return [...selectedValues, ...notSelectedValues]
}

/**
 * The number of milliseconds of delay before changing the filter value
 *
 * @type {200}
 */
export const FILTER_DEBOUNCE_MS: 200 = 200
