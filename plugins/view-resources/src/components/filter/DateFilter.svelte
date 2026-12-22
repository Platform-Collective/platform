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
  import core, { ISSUE_LIST_CLASS } from '@hcengineering/core'
  import { getClient } from '@hcengineering/presentation'
  import { Label, ModernCheckbox, RangeDatePopup, SelectPopup, SimpleDatePopup, showPopup } from '@hcengineering/ui'
  import { Filter, FilterMode } from '@hcengineering/view'
  import { createEventDispatcher, onMount } from 'svelte'
  import view from '../../plugin'
  import {
    canExcludeIssueDueMode,
    formatIssueDueDay,
    issueDueChoices,
    issueDueModes,
    readIssueDueDay
  } from '../../issue-due-calendar'

  // export let _class: Ref<Class<Doc>>
  // export let space: Ref<Space> | undefined = undefined
  export let filter: Filter
  export let onChange: (e: Filter) => void

  const client = getClient()
  const issueDue = filter.key.key === 'dueDate' && client.getHierarchy().isDerived(filter.key._class, ISSUE_LIST_CLASS)
  let exclude = filter.excludeDateRange === true

  const isDate = filter.key.attribute.type._class === core.class.TypeDate

  filter.modes = isDate
    ? [
        view.filter.FilterDateOutdated,
        view.filter.FilterDateToday,
        view.filter.FilterDateYesterday,
        view.filter.FilterDateWeek,
        view.filter.FilterDateNextW,
        view.filter.FilterDateM,
        view.filter.FilterDateNextM,
        view.filter.FilterDateCustom,
        view.filter.FilterBefore,
        view.filter.FilterAfter,
        view.filter.FilterDateBetween,
        view.filter.FilterDateNotSpecified
      ]
    : [
        view.filter.FilterDateToday,
        view.filter.FilterDateYesterday,
        view.filter.FilterDateWeek,
        view.filter.FilterDateM,
        view.filter.FilterDateCustom,
        view.filter.FilterBefore,
        view.filter.FilterAfter,
        view.filter.FilterDateBetween
      ]
  if (issueDue) {
    const legacy = [
      view.filter.FilterDateOutdated,
      view.filter.FilterDateToday,
      view.filter.FilterDateWeek,
      view.filter.FilterDateNextW
    ]
    filter.modes = [
      ...issueDueChoices.map((choice) => issueDueModes[choice][0]),
      ...filter.modes.filter((mode) => !legacy.includes(mode))
    ]
  }
  filter.mode = filter.mode === undefined ? filter.modes[0] : filter.mode

  const dispatch = createEventDispatcher<{ close: void }>()

  let modes: FilterMode[] = []

  client.findAll(view.class.FilterMode, { _id: { $in: filter.modes } }).then((res) => {
    modes = res.filter((mode) => !issueDue || !issueDueChoices.some((choice) => issueDueModes[choice][0] === mode._id))
  })

  function showPicker() {
    if (filter.mode === view.filter.FilterDateBetween) {
      showPopup(
        RangeDatePopup,
        {
          label: filter.key.attribute.label,
          startDate: readIssueDueDay(filter.value[0]) ?? null,
          endDate: readIssueDueDay(filter.value[1]) ?? null
        },
        undefined,
        (res) => {
          if (res?.startDate) {
            const value: Date[] = [res.startDate]
            if (res.endDate && res.startDate !== res.endDate) {
              value.push(res.endDate)
            }
            filter.value = issueDue ? value.map(formatIssueDueDay) : value
            filter.excludeDateRange = issueDue && exclude ? true : undefined
            onChange(filter)
            dispatch('close')
          }
        }
      )
    } else {
      showPopup(SimpleDatePopup, { currentDate: readIssueDueDay(filter.value[0]) ?? null }, undefined, (res) => {
        if (res) {
          filter.value = issueDue && filter.mode === view.filter.FilterDateCustom ? [formatIssueDueDay(res)] : [res]
          filter.excludeDateRange =
            issueDue && filter.mode === view.filter.FilterDateCustom && exclude ? true : undefined
          onChange(filter)
          dispatch('close')
        }
      })
    }
  }

  onMount(() => {
    if (pickerFilters.includes(filter.mode)) {
      showPicker()
    }
  })

  function chooseQuick(mode: FilterMode['_id']): void {
    onChange({ ...filter, mode, value: [], excludeDateRange: exclude ? true : undefined })
    dispatch('close')
  }

  const pickerFilters = [
    view.filter.FilterDateCustom,
    view.filter.FilterBefore,
    view.filter.FilterAfter,
    view.filter.FilterDateBetween
  ]
</script>

{#if !pickerFilters.includes(filter.mode)}
  {#if issueDue}
    <div class="due-choices">
      <ModernCheckbox labelIntl={view.string.ExcludeDateRange} bind:checked={exclude} />
      {#each issueDueChoices as choice (choice)}
        <button type="button" on:click={() => chooseQuick(issueDueModes[choice][0])}>
          <Label label={issueDueModes[choice][1]} />
        </button>
      {/each}
    </div>
  {/if}
  <SelectPopup
    value={modes.filter((it) => !exclude || canExcludeIssueDueMode(it._id)).map((it) => ({ ...it, id: it._id }))}
    on:close={(evt) => {
      if (evt.detail) {
        filter.mode = evt.detail
        filter.excludeDateRange =
          issueDue &&
          exclude &&
          (filter.mode === view.filter.FilterDateBetween || filter.mode === view.filter.FilterDateCustom)
            ? true
            : undefined
        if (pickerFilters.includes(filter.mode)) {
          showPicker()
        } else {
          onChange(filter)
          dispatch('close')
        }
      }
    }}
  />
{/if}

<style>
  .due-choices {
    display: grid;
    padding: 0.25rem 0.5rem;
  }

  .due-choices button {
    min-height: 2.75rem;
    padding-inline: 0.5rem;
    color: inherit;
    text-align: start;
  }

  .due-choices button:hover,
  .due-choices button:focus-visible {
    background: var(--theme-button-hovered);
  }
</style>
