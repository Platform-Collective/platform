import type { Class, DocumentQuery, Doc, Ref } from '@hcengineering/core'
import type { Filter, FilterMode } from '@hcengineering/view'
import { makeFilterQuery, type ResourceResolver } from '../filter/query-builder'
import { formatIssueDueDay, issueDueCalendar, issueDueCustomRange, readIssueDueDay } from '../issue-due-calendar'

const mockResult = async (filter: Filter): Promise<{ $in: unknown }> => ({ $in: filter.value })
const mockResolveResource = jest.fn(async () => mockResult)

const mockMode = { result: 'mock:resource:Result' as any } as unknown as FilterMode
const mockFilter = (key: string, value: unknown[], idx = 1): Filter => ({
  key: { _class: '' as any, key, attribute: undefined as any, label: '' as any, component: '' as any },
  mode: 'mock:mode:In' as any,
  modes: [],
  value: value as any,
  index: idx
})

describe('makeFilterQuery', () => {
  beforeEach(() => {
    mockResolveResource.mockClear()
  })

  it('returns base query when filter list is empty', async () => {
    const base: DocumentQuery<Doc> = { space: 'foo' as any }
    const out = await makeFilterQuery(base, [], async () => mockMode, mockResolveResource as any)
    expect(out).toEqual({ space: 'foo' })
    expect(mockResolveResource).not.toHaveBeenCalled()
  })

  it('unites adjacent due ranges and retains the exclusion', async () => {
    const overdue = { dayEnd: 100, timeEnd: 200 }
    const today = { dayStart: 100, dayEnd: 200, timeStart: 200, timeEnd: 300 }
    const excluded = { dayStart: 200, dayEnd: 300, timeStart: 300, timeEnd: 400, exclude: true }
    const filters = [overdue, today, excluded].map((range, index) => {
      const filter = mockFilter('dueDate', [range], index + 1)
      filter.key._class = 'tracker:class:Issue' as Ref<Class<Doc>>
      return filter
    })
    const resolve: ResourceResolver = async <T> (): Promise<T> =>
      (async (filter: Filter) => ({ $issueDueCalendar: filter.value })) as T

    expect(await makeFilterQuery({}, filters, async () => mockMode, resolve)).toEqual({
      $issueDueCalendar: [{ dayEnd: 200, timeEnd: 300 }, excluded]
    })
  })

  it('combines a saved absolute range and today as alternatives, then subtracts the selected exclusion', async () => {
    const now = new Date(2026, 10, 29, 13)
    const today = issueDueCalendar('today', now, 1)
    const later = issueDueCustomRange(['2026-12-03', '2026-12-05'])[0]
    const excluded = issueDueCustomRange(['2026-12-04', '2026-12-04'], true)[0]
    const filters = [today, later, excluded].map((range, index) => {
      const filter = mockFilter('dueDate', [range], index + 1)
      filter.key._class = 'tracker:class:Issue' as Ref<Class<Doc>>
      return filter
    })
    const resolve: ResourceResolver = async <T> (): Promise<T> =>
      (async (filter: Filter) => ({ $issueDueCalendar: filter.value })) as T

    const combined = await makeFilterQuery({}, filters, async () => mockMode, resolve)
    expect(combined.$issueDueCalendar).toEqual([
      { dayStart: today.dayStart, dayEnd: later.dayEnd, timeStart: today.timeStart, timeEnd: later.timeEnd },
      {
        dayStart: today.dayEnd,
        dayEnd: later.dayStart,
        timeStart: today.timeEnd,
        timeEnd: later.timeStart,
        exclude: true
      },
      excluded
    ])
  })

  it('renders and re-encodes a saved date chip as the selected local day', () => {
    const day = readIssueDueDay('2026-01-02')
    expect(day).toEqual(new Date(2026, 0, 2))
    if (day === undefined) throw new Error('Expected the saved calendar day')
    expect(formatIssueDueDay(day)).toBe('2026-01-02')
  })

  it('resolves the resource then AND-combines a single $in filter', async () => {
    const base: DocumentQuery<Doc> = {}
    const filters: Filter[] = [mockFilter('status', ['a', 'b'])]
    const out = await makeFilterQuery(base, filters, async () => mockMode, mockResolveResource as any)
    expect(out).toEqual({ status: { $in: ['a', 'b'] } })
    expect(mockResolveResource).toHaveBeenCalledWith('mock:resource:Result')
  })

  it('intersects $in operators across two filters on same key', async () => {
    const base: DocumentQuery<Doc> = {}
    const filters: Filter[] = [mockFilter('status', ['a', 'b'], 1), mockFilter('status', ['b', 'c'], 2)]
    const out = await makeFilterQuery(base, filters, async () => mockMode, mockResolveResource as any)
    expect(out).toEqual({ status: { $in: ['b'] } })
  })

  it('intersects $gte/$lte date bounds across two filters on same key', async () => {
    const base: DocumentQuery<Doc> = {}
    // Each filter emits a { $gte, $lte } range from [gte, lte] — mimics the
    // real before/after/dateToday date outputs.
    const rangeResult = async (filter: Filter): Promise<{ $gte: unknown, $lte: unknown }> => ({
      $gte: filter.value[0],
      $lte: filter.value[1]
    })
    const resolveRange = jest.fn(async () => rangeResult)
    const filters: Filter[] = [mockFilter('dueDate', [10, 100], 1), mockFilter('dueDate', [20, 80], 2)]
    const out = await makeFilterQuery(base, filters, async () => mockMode, resolveRange as any)
    // The tighter bound must win on each side: $gte = max(10, 20), $lte = min(100, 80).
    expect(out).toEqual({ dueDate: { $gte: 20, $lte: 80 } })
  })

  it('preserves base query fields untouched by the filters', async () => {
    const base: DocumentQuery<Doc> = { space: 'foo' as any, modifiedOn: 123 }
    const filters: Filter[] = [mockFilter('status', ['x'])]
    const out = await makeFilterQuery(base, filters, async () => mockMode, mockResolveResource as any)
    expect(out).toEqual({ space: 'foo', modifiedOn: 123, status: { $in: ['x'] } })
  })

  it('skips filters whose mode resolver returns undefined', async () => {
    const base: DocumentQuery<Doc> = {}
    const filters: Filter[] = [mockFilter('status', ['x'])]
    const out = await makeFilterQuery(base, filters, async () => undefined, mockResolveResource as any)
    expect(out).toEqual({})
    expect(mockResolveResource).not.toHaveBeenCalled()
  })

  it('does not mutate the caller-owned base query (deep clone)', async () => {
    // The caller usually passes a stable `query` prop. If the helper mutated
    // it the next reactive cycle would start from corrupt state. Verified by
    // composing onto a base that already has a nested object at the filter's
    // target key — the resulting `out` must merge, but `base` must survive
    // unchanged.
    const base: DocumentQuery<Doc> = { status: { $in: ['initial'] } }
    const baseSnapshot = JSON.parse(JSON.stringify(base))
    const filters: Filter[] = [mockFilter('status', ['x'])]
    await makeFilterQuery(base, filters, async () => mockMode, mockResolveResource as any)
    expect(base).toEqual(baseSnapshot)
  })
  it('ignores prototype-polluting keys in filter results and filter keys', async () => {
    const polluted = JSON.parse('{"$in": ["a"], "__proto__": {"polluted": true}, "constructor": {"x": 1}}')
    const resolvePolluted = jest.fn(async () => async () => polluted)
    const base: DocumentQuery<Doc> = { status: { $in: ['a', 'b'] } }
    const filters: Filter[] = [mockFilter('status', [], 1), mockFilter('__proto__', [], 2)]
    const out = await makeFilterQuery(base, filters, async () => mockMode, resolvePolluted as any)
    expect(out).toEqual({ status: { $in: ['a'] } })
    expect(({} as any).polluted).toBeUndefined()
    expect((out as any).status.polluted).toBeUndefined()
  })
})

describe('makeFilterQuery with an emptied tick-list filter', () => {
  const resultOf = (result: unknown): any => jest.fn(async () => async () => result)

  it('leaves out a filter whose selection is empty instead of matching nothing', async () => {
    const out = await makeFilterQuery(
      { space: 'foo' as any },
      [mockFilter('milestone', [])],
      async () => mockMode,
      resultOf({ $in: [] })
    )
    expect(out).toEqual({ space: 'foo' })
  })

  it('leaves out an emptied "is not" and an emptied "all" filter too', async () => {
    const nin = await makeFilterQuery({}, [mockFilter('milestone', [])], async () => mockMode, resultOf({ $nin: [] }))
    const all = await makeFilterQuery({}, [mockFilter('labels', [])], async () => mockMode, resultOf({ $all: [] }))
    expect(nin).toEqual({})
    expect(all).toEqual({})
  })

  it('keeps a filter that has no values by design, such as a date mode', async () => {
    const out = await makeFilterQuery(
      {},
      [mockFilter('dueDate', [])],
      async () => mockMode,
      resultOf({ $exists: false })
    )
    expect(out).toEqual({ dueDate: { $exists: false } })
  })

  it('keeps an empty intersection of two filters on the same key', async () => {
    const filters: Filter[] = [mockFilter('status', ['a'], 1), mockFilter('status', ['b'], 2)]
    const out = await makeFilterQuery({}, filters, async () => mockMode, mockResolveResource as any)
    expect(out).toEqual({ status: { $in: [] } })
  })

  it('keeps an empty result from a nested filter, such as a date condition that matches nothing', async () => {
    // A nested filter copies the inner filter's value; a date mode has no values, so the list is empty by
    // design. The inner filter matched no document, so the outer one must match nothing too.
    const nested: Filter = { ...mockFilter('dueDate', [], 2), mode: 'mock:mode:Today' as any }
    const filter: Filter = { ...mockFilter('assignee', []), nested }
    const out = await makeFilterQuery({}, [filter], async () => mockMode, resultOf({ $in: [] }))
    expect(out).toEqual({ assignee: { $in: [] } })
  })

  it('keeps an empty result from a mode without a value selector', async () => {
    const noSelector = { ...mockMode, disableValueSelector: true } as unknown as FilterMode
    const out = await makeFilterQuery({}, [mockFilter('_id', [])], async () => noSelector, resultOf({ $in: [] }))
    expect(out).toEqual({ _id: { $in: [] } })
  })
})
