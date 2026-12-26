<!-- SPDX-License-Identifier: EPL-2.0 -->

<script lang="ts">
  import { DropdownLabels, Label } from '@hcengineering/ui'
  import { createEventDispatcher } from 'svelte'
  import { INITIAL_LIST_SIZES } from '../list-auto-load'
  import view from '../plugin'

  export let selected: number
  export let options: number[] = INITIAL_LIST_SIZES

  const dispatch = createEventDispatcher<{ selected: string }>()
  $: sizes = options.map((value) => ({ id: String(value), label: String(value) }))
</script>

<div class="antiCard-menu__item">
  <span class="overflow-label"><Label label={view.string.InitialListSize} /></span>
  <DropdownLabels
    label={view.string.InitialListSize}
    kind="regular"
    size="medium"
    items={sizes}
    selected={String(selected)}
    width="10rem"
    justify="left"
    dataId="initialListSize"
    enableSearch={false}
    autoSelect={false}
    on:selected={({ detail }) => dispatch('selected', String(detail))}
  />
</div>
