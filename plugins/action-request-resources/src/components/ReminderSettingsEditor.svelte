<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import actionRequest, {
    DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS,
    MAX_ACTION_REQUEST_REMINDERS,
    MAX_ACTION_REQUEST_REMINDER_INTERVAL,
    type ActionRequestReminderUnit
  } from '@hcengineering/action-request'
  import { DropdownLabelsIntl, Label, NumberInput, ToggleWithLabel, type DropdownIntlItem } from '@hcengineering/ui'
  import { createEventDispatcher } from 'svelte'

  export let enabled = DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderEnabled
  export let interval = DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderInterval
  export let unit: ActionRequestReminderUnit = DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderIntervalUnit
  export let limit = DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderLimit
  export let disabled = false
  export let showScheduleHint = false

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
    {#if showScheduleHint}
      <span class="schedule-hint"><Label label={actionRequest.string.ReminderScheduleHint} /></span>
    {/if}
    <div class="fields">
      <div>
        <Label label={actionRequest.string.ReminderInterval} />
        <NumberInput
          bind:value={interval}
          minValue={1}
          maxValue={MAX_ACTION_REQUEST_REMINDER_INTERVAL}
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
          maxValue={MAX_ACTION_REQUEST_REMINDERS}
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

  .schedule-hint {
    font-size: 0.75rem;
    color: var(--theme-dark-color);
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
