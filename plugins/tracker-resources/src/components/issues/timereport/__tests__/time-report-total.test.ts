//
// SPDX-License-Identifier: EPL-2.0
//
import { type Doc, type Ref, type Space } from '@hcengineering/core'
import { type TimeSpendReport } from '@hcengineering/tracker'
import {
  calcTimeReportGroupTotal,
  getMissingTimeReportIds,
  getTimeReportQueryBatches,
  type TimeReportTotalEntry
} from '../time-report-total'

const projectA = 'project-a' as Ref<Space>
const projectB = 'project-b' as Ref<Space>

function report (n: number, value: number, space: Ref<Space> = projectA): TimeReportTotalEntry {
  return { _id: `report-${n}` as Ref<TimeSpendReport>, value, space }
}

function proj (entries: TimeReportTotalEntry[]): Doc[] {
  return entries.map((it) => ({ _id: it._id }) as unknown as Doc)
}

describe('time report group total', () => {
  // A list group loads only its first 20 rows by default.
  const group = Array.from({ length: 25 }, (_, i) => report(i, 1))
  const loaded = group.slice(0, 20)
  const notLoaded = group.slice(20)

  it('lists only the reports of the group that are not loaded', () => {
    expect(getMissingTimeReportIds(proj(group), loaded)).toEqual(notLoaded.map((it) => it._id))
    expect(getMissingTimeReportIds(proj(loaded), loaded)).toEqual([])
    expect(getMissingTimeReportIds(undefined, loaded)).toEqual([])
  })

  it('sums all reports of a group larger than the loaded rows', () => {
    expect(calcTimeReportGroupTotal(proj(group), loaded, notLoaded)).toEqual({ total: 25, space: projectA })
  })

  it('shows no total while reports of the group are still missing', () => {
    expect(calcTimeReportGroupTotal(proj(group), loaded, undefined)).toBeUndefined()
    expect(calcTimeReportGroupTotal(proj(group), loaded, notLoaded.slice(1))).toBeUndefined()
  })

  it('sums the loaded rows when the whole group is loaded', () => {
    expect(calcTimeReportGroupTotal(proj(loaded), loaded, undefined)).toEqual({ total: 20, space: projectA })
    expect(calcTimeReportGroupTotal(undefined, [report(1, 1.5), report(2, 2)], undefined)).toEqual({
      total: 3.5,
      space: projectA
    })
  })

  it('prefers the live loaded value over fetched data', () => {
    const edited = [report(0, 4), ...loaded.slice(1)]
    expect(calcTimeReportGroupTotal(proj(group), edited, [report(0, 1), ...notLoaded])?.total).toBe(28)
  })

  it('drops the shared project when the group mixes projects', () => {
    const mixed = [...notLoaded.slice(0, -1), report(24, 2, projectB)]
    expect(calcTimeReportGroupTotal(proj(group), loaded, mixed)).toEqual({ total: 26, space: undefined })
  })

  it('treats missing values as zero and returns an empty total for an empty group', () => {
    expect(
      calcTimeReportGroupTotal(proj([report(1, 0)]), [{ _id: report(1, 0)._id, space: projectA }], undefined)
    ).toEqual({ total: 0, space: projectA })
    expect(calcTimeReportGroupTotal([], [], undefined)).toEqual({ total: 0, space: undefined })
  })

  it('splits large id lists into query batches', () => {
    const ids = Array.from({ length: 450 }, (_, i) => `report-${i}` as Ref<TimeSpendReport>)
    expect(getTimeReportQueryBatches(ids).map((it) => it.length)).toEqual([200, 200, 50])
    expect(getTimeReportQueryBatches([])).toEqual([])
  })
})
