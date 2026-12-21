<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import actionRequest, { type ActionRequestReminderUnit } from '@hcengineering/action-request'
  import { DropdownLabelsIntl, Label, NumberInput, ToggleWithLabel, type DropdownIntlItem } from '@hcengineering/ui'
  import { createEventDispatcher } from 'svelte'

  export let enabled = true
  export let interval = 2
  export let unit: ActionRequestReminderUnit = 'days'
  export let limit = 3
  export let disabled = false

  const dispatch = createEventDispatcher<{ change: undefined }>()
  const units: DropdownIntlItem[] = [
    { id: 'hours', label: actionRequest.string.ReminderHours },
    { id: 'days', label: actionRequest.string.ReminderDays }
  ]

  function changed(): void {
    dispatch('change')
  }
</script>

<div class="reminder-settings">
  <ToggleWithLabel label={actionRequest.string.ReminderEnabled} bind:on={enabled} {disabled} on:change={changed} />
  {#if enabled}
    <div class="fields">
      <div>
        <Label label={actionRequest.string.ReminderInterval} />
        <NumberInput
          bind:value={interval}
          minValue={1}
          maxValue={10000}
          maxDigitsAfterPoint={0}
          {disabled}
          on:change={changed}
        />
      </div>
      <DropdownLabelsIntl items={units} bind:selected={unit} {disabled} justify="left" on:selected={changed} />
      <div>
        <Label label={actionRequest.string.ReminderLimit} />
        <NumberInput
          bind:value={limit}
          minValue={1}
          maxValue={100}
          maxDigitsAfterPoint={0}
          {disabled}
          on:change={changed}
        />
      </div>
    </div>
  {/if}
</div>

<style lang="scss">
  .reminder-settings {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    width: 100%;
  }

  .fields {
    display: flex;
    align-items: end;
    flex-wrap: wrap;
    gap: 0.75rem;
  }

  @media (max-width: 480px) {
    .fields {
      align-items: stretch;
      flex-direction: column;
    }
  }
</style>
