<!--
// Copyright © 2023 Hardcore Engineering Inc.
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
  import { ISSUE_LIST_CLASS, Ref, Timestamp } from '@hcengineering/core'
  import { getClient } from '@hcengineering/presentation'
  import { formatIssueDueDay, readIssueDueDay } from '../../issue-due-calendar'
  import DatePresenter from './DatePresenter.svelte'
  import { Label, RangeDatePopup, SimpleDatePopup, showPopup } from '@hcengineering/ui'
  import view from '../../plugin'
  import { Filter, FilterMode } from '@hcengineering/view'

  export let filter: Filter
  export let onChange: (e: Filter) => void
  export let value: Array<Date | Timestamp | string>
  $: calendarRange =
    filter.key.key === 'dueDate' &&
    (filter.mode === view.filter.FilterDateBetween || filter.mode === view.filter.FilterDateCustom) &&
    (filter.key._class === ISSUE_LIST_CLASS ||
      getClient().getHierarchy().isDerived(filter.key._class, ISSUE_LIST_CLASS))
  $: values = value.map((date) => (calendarRange ? readIssueDueDay(date) : new Date(date))).filter(isDate)

  function isDate(date: Date | undefined): date is Date {
    return date !== undefined && Number.isFinite(date.getTime())
  }

  $: checkValues(filter.mode, calendarRange)

  function checkValues(mode: Ref<FilterMode>, dateRange: boolean): void {
    if (mode !== view.filter.FilterDateBetween && filter.value.length !== 1) {
      showPicker()
    } else if (
      mode === view.filter.FilterDateBetween &&
      filter.value.length !== 2 &&
      !(dateRange && filter.value.length === 1)
    ) {
      showPicker()
    }
  }

  function showPicker(): void {
    if (filter.mode === view.filter.FilterDateBetween) {
      showPopup(
        RangeDatePopup,
        { label: filter.key.attribute.label, startDate: null, endDate: null },
        undefined,
        (res) => {
          if (res?.startDate) {
            const value: Date[] = [res.startDate]
            if (res.endDate && res.startDate !== res.endDate) {
              value.push(res.endDate)
            }
            filter.value = calendarRange ? value.map(formatIssueDueDay) : value
            onChange(filter)
          }
        }
      )
    } else {
      showPopup(SimpleDatePopup, { currentDate: null }, undefined, (res) => {
        if (res) {
          filter.value = calendarRange ? [formatIssueDueDay(res)] : [res]
          onChange(filter)
        }
      })
    }
  }
</script>

<div class="flex flex-gap-1">
  {#if values.length > 0}
    <DatePresenter value={values[0]} />
    {#if values.length > 1}
      <Label label={view.string.And} />
      <DatePresenter value={values[1]} />
    {/if}
  {/if}
</div>
