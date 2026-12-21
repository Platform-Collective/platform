<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import actionRequest, {
    DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS,
    type ActionRequestReminderUnit,
    type WorkspaceActionRequestSettings
  } from '@hcengineering/action-request'
  import core from '@hcengineering/core'
  import { createQuery, getClient } from '@hcengineering/presentation'
  import { Breadcrumb, Header, Label, Scroller } from '@hcengineering/ui'
  import ReminderSettingsEditor from './ReminderSettingsEditor.svelte'
  import { showActionRequestError } from '../errors'

  const client = getClient()
  const query = createQuery()
  let settings: WorkspaceActionRequestSettings | undefined
  let enabled = DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderEnabled
  let interval = DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderInterval
  let unit: ActionRequestReminderUnit = DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderIntervalUnit
  let limit = DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderLimit
  let saving = false
  let loaded = false

  query.query(
    actionRequest.class.WorkspaceActionRequestSettings,
    { _id: actionRequest.ids.WorkspaceActionRequestSettings },
    (result) => {
      settings = result[0]
      loaded = true
    }
  )

  $: if (settings !== undefined) {
    enabled = settings.reminderEnabled ?? DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderEnabled
    interval = settings.reminderInterval ?? DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderInterval
    unit = settings.reminderIntervalUnit ?? DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderIntervalUnit
    limit = settings.reminderLimit ?? DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderLimit
  }

  async function save(): Promise<void> {
    if (saving) return
    saving = true
    const values = {
      reminderEnabled: enabled,
      reminderInterval: interval,
      reminderIntervalUnit: unit,
      reminderLimit: limit
    }
    try {
      if (settings === undefined) {
        await client.createDoc(
          actionRequest.class.WorkspaceActionRequestSettings,
          core.space.Workspace,
          { enabled: true, ...values },
          actionRequest.ids.WorkspaceActionRequestSettings
        )
      } else {
        await client.update(settings, values)
      }
    } catch (error) {
      await showActionRequestError(actionRequest.string.StatusChangeFailed, error)
    } finally {
      saving = false
    }
  }
</script>

<div class="hulyComponent">
  <Header adaptive="disabled">
    <Breadcrumb
      icon={actionRequest.icon.ActionRequests}
      label={actionRequest.string.WorkspaceReminderSettings}
      size="large"
      isCurrent
    />
  </Header>
  <div class="hulyComponent-content__column content">
    <Scroller align="center" padding="var(--spacing-3)" bottomPadding="var(--spacing-3)">
      <div class="hulyComponent-content columns settings-content">
        <div class="description">
          <Label label={actionRequest.string.WorkspaceReminderSettings} />
          <div class="content-dark-color">
            <Label label={actionRequest.string.WorkspaceReminderSettingsDescription} />
          </div>
        </div>
        {#if loaded}
          <ReminderSettingsEditor bind:enabled bind:interval bind:unit bind:limit on:change={() => void save()} />
        {/if}
      </div>
    </Scroller>
  </div>
</div>

<style lang="scss">
  .settings-content {
    gap: 1rem;
  }

  .description {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
</style>
