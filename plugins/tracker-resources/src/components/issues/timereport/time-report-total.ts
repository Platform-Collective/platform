//
// SPDX-License-Identifier: EPL-2.0
//

import { type Doc, type Ref, type Space } from '@hcengineering/core'
import { type TimeSpendReport } from '@hcengineering/tracker'

const TIME_REPORT_QUERY_BATCH_SIZE = 200

/** The fields of a time report needed for a group total. */
export interface TimeReportTotalEntry {
  _id: Ref<TimeSpendReport>
  value?: number
  space: Ref<Space>
}

export interface TimeReportGroupTotal {
  total: number
  /** The project shared by all reports of the group, `undefined` for mixed groups. */
  space: Ref<Space> | undefined
}

/**
 * Ids of the group's reports that are not among the loaded rows. A list group
 * loads only its first rows, `allDocs` holds every document of the group.
 */
export function getMissingTimeReportIds (
  allDocs: Doc[] | undefined,
  loaded: TimeReportTotalEntry[]
): Array<Ref<TimeSpendReport>> {
  if (allDocs === undefined) return []
  const loadedIds = new Set(loaded.map((it) => it._id))
  return allDocs.map((it) => it._id as Ref<TimeSpendReport>).filter((id) => !loadedIds.has(id))
}

/** Splits report ids into query batches of a bounded size. */
export function getTimeReportQueryBatches (ids: Array<Ref<TimeSpendReport>>): Array<Array<Ref<TimeSpendReport>>> {
  const batches: Array<Array<Ref<TimeSpendReport>>> = []
  for (let i = 0; i < ids.length; i += TIME_REPORT_QUERY_BATCH_SIZE) {
    batches.push(ids.slice(i, i + TIME_REPORT_QUERY_BATCH_SIZE))
  }
  return batches
}

/**
 * Total reported time of a list group. Loaded rows are live and take
 * precedence, fetched reports complete the rows that are not loaded. Returns
 * `undefined` while any report of the group is still missing, so a partial
 * sum is never shown as the group total.
 */
export function calcTimeReportGroupTotal (
  allDocs: Doc[] | undefined,
  loaded: TimeReportTotalEntry[],
  fetched: TimeReportTotalEntry[] | undefined
): TimeReportGroupTotal | undefined {
  const byId = new Map<Ref<TimeSpendReport>, TimeReportTotalEntry>()
  for (const it of fetched ?? []) byId.set(it._id, it)
  for (const it of loaded) byId.set(it._id, it)

  let reports: TimeReportTotalEntry[]
  if (allDocs === undefined) {
    reports = loaded
  } else {
    reports = []
    for (const doc of allDocs) {
      const report = byId.get(doc._id as Ref<TimeSpendReport>)
      if (report === undefined) return undefined
      reports.push(report)
    }
  }

  const firstSpace = reports[0]?.space
  return {
    total: reports.reduce((sum, it) => sum + (it.value ?? 0), 0),
    space: reports.every((it) => it.space === firstSpace) ? firstSpace : undefined
  }
}
