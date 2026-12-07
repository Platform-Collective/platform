<!--
// Copyright © 2026 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
-->
<script lang="ts">
  import { Doc } from '@hcengineering/core'
  import { getClient } from '@hcengineering/presentation'
  import { TimeSpendReport } from '@hcengineering/tracker'
  import { floorFractionDigits } from '@hcengineering/ui'
  import tracker from '../../../plugin'
  import TimePresenter from './TimePresenter.svelte'
  import {
    calcTimeReportGroupTotal,
    getMissingTimeReportIds,
    getTimeReportQueryBatches,
    type TimeReportTotalEntry
  } from './time-report-total'

  export let docs: TimeSpendReport[] = []
  // All documents of the group, docs may hold only the loaded part of it.
  export let allDocs: Doc[] | undefined = undefined

  const client = getClient()
  let fetched: TimeReportTotalEntry[] | undefined = undefined
  let fetchedIds = new Set<TimeSpendReport['_id']>()
  let fetchSeq = 0

  $: missingIds = getMissingTimeReportIds(allDocs, docs)
  $: void fetchMissing(missingIds)

  // One-shot fetch of the value and project of the reports that are not
  // loaded, repeated only when the group gains reports that were not fetched.
  async function fetchMissing(ids: Array<TimeSpendReport['_id']>): Promise<void> {
    if (ids.every((id) => fetchedIds.has(id))) return

    const seq = ++fetchSeq
    fetchedIds = new Set(ids)
    fetched = undefined

    try {
      const responses = await Promise.all(
        getTimeReportQueryBatches(ids).map((batch) =>
          client.findAll(
            tracker.class.TimeSpendReport,
            { _id: { $in: batch } },
            { projection: { _id: 1, value: 1, space: 1 } }
          )
        )
      )
      if (seq === fetchSeq) {
        fetched = responses.flat()
      }
    } catch (err: unknown) {
      if (seq === fetchSeq) {
        // Allow a later retry and keep the total hidden instead of showing a partial sum.
        fetchedIds = new Set()
      }
      console.error('Failed to load time reports for the group total', err)
    }
  }

  $: groupTotal = calcTimeReportGroupTotal(allDocs, docs, fetched)
  $: total = groupTotal !== undefined ? floorFractionDigits(groupTotal.total, 3) : undefined
  $: space = groupTotal?.space
</script>

{#if total !== undefined}
  <TimePresenter value={total} {space} hoursOnly={space === undefined} accent />
{/if}
