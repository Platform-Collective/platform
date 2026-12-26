<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import actionRequest, {
    actionRequestId,
    ActionRequestStatus,
    DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS,
    getActionRequestReminderAttemptCount,
    type ActionRequest,
    type ActionRequestReminderUnit
  } from '@hcengineering/action-request'
  import type { Person } from '@hcengineering/contact'
  import { PersonRefPresenter } from '@hcengineering/contact-resources'
  import { getClient, pluginConfigurationStore } from '@hcengineering/presentation'
  import type { Issue } from '@hcengineering/tracker'
  import { Button, DatePresenter, Icon, Label } from '@hcengineering/ui'
  import { createEventDispatcher } from 'svelte'
  import { canNavigateToRequestComment, getCancelReasonLabel } from '../cancel-reasons'
  import { getActionRequestActions } from '../permissions'
  import { showActionRequestError } from '../errors'
  import { navigateToRequestComment, replyToRequestComment } from '../request-navigation'
  import { getActionRequestStatusDetails, getActionRequestStatusLabel } from '../status-details'
  import ReminderSettingsEditor from './ReminderSettingsEditor.svelte'

  export let request: ActionRequest
  export let issue: Issue
  export let currentPerson: Person['_id'] | undefined
  export let showIssue = false
  export let recipientIsMember = true

  const client = getClient()
  const dispatch = createEventDispatcher<{ navigate: undefined }>()
  let reminderEnabled = DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderEnabled
  let reminderInterval = DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderInterval
  let reminderIntervalUnit: ActionRequestReminderUnit = DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderIntervalUnit
  let reminderLimit = DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderLimit
  $: actions = getActionRequestActions(request, currentPerson)
  $: canJump = canNavigateToRequestComment(request)
  $: cancelReasonLabel = getCancelReasonLabel(request.cancelReason)
  $: statusDetails = getActionRequestStatusDetails(request)
  $: canManageReminders = actions.canEditDueDate && request.status === ActionRequestStatus.Pending
  $: remindersRemaining = Math.max(
    0,
    (request.reminderLimit ?? DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderLimit) -
      getActionRequestReminderAttemptCount(request)
  )
  $: skippedReminderOn =
    actions.canEditDueDate && request.lastReminderAttemptOn !== request.lastReminderOn
      ? request.lastReminderAttemptOn
      : undefined
  $: reminderConfiguration = $pluginConfigurationStore.configuration.get(actionRequestId)
  $: remindersActive =
    request.reminderEnabled === true &&
    reminderConfiguration?.enabled === true &&
    reminderConfiguration.modifiedOn === request.reminderModuleModifiedOn
  $: reminderEnabled = remindersActive
  $: reminderInterval = request.reminderInterval ?? DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderInterval
  $: reminderIntervalUnit =
    request.reminderIntervalUnit ?? DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderIntervalUnit
  $: reminderLimit = request.reminderLimit ?? DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderLimit

  async function jump(): Promise<void> {
    if (!canJump || request.message === undefined) return
    await navigateToRequestComment(issue, request.message)
    dispatch('navigate')
  }

  async function reply(): Promise<void> {
    if (request.message === undefined) return
    await replyToRequestComment(issue, request.message)
    dispatch('navigate')
  }

  async function setStatus(status: ActionRequestStatus): Promise<void> {
    try {
      await client.update(request, { status })
    } catch (error) {
      await showActionRequestError(actionRequest.string.StatusChangeFailed, error)
    }
  }

  async function updateDueDate(value: number | null): Promise<void> {
    try {
      await client.update(request, { dueDate: value })
    } catch (error) {
      await showActionRequestError(actionRequest.string.StatusChangeFailed, error)
    }
  }

  async function updateReminders(): Promise<void> {
    try {
      await client.update(request, {
        reminderEnabled,
        reminderInterval,
        reminderIntervalUnit,
        reminderLimit
      })
    } catch (error) {
      await showActionRequestError(actionRequest.string.StatusChangeFailed, error)
    }
  }

  async function remindNow(): Promise<void> {
    try {
      await client.update(request, { reminderRequestedOn: Date.now() })
    } catch (error) {
      await showActionRequestError(actionRequest.string.StatusChangeFailed, error)
    }
  }

  async function disableReminders(): Promise<void> {
    reminderEnabled = false
    await updateReminders()
  }
</script>

<article class="request-row">
  {#if showIssue}
    {#if canJump}
      <button class="issue-link" type="button" on:click={jump}>
        <strong>{issue.identifier}</strong>
        <span>{issue.title}</span>
      </button>
    {:else}
      <div class="issue-link">
        <strong>{issue.identifier}</strong>
        <span>{issue.title}</span>
      </div>
    {/if}
  {/if}
  <div class="people">
    <div class="person">
      <Label label={actionRequest.string.Requester} />
      <PersonRefPresenter value={request.requester} shouldShowAvatar={false} disabled />
    </div>
    <div class="person">
      <Label label={actionRequest.string.Assignee} />
      <PersonRefPresenter value={request.assignee} shouldShowAvatar={false} disabled />
    </div>
  </div>
  <div class="details">
    <span class="status {request.status}">
      <Icon icon={actionRequest.icon.ActionRequests} size="x-small" />
      <Label label={getActionRequestStatusLabel(request)} />
    </span>
    {#if cancelReasonLabel}
      <span class="cancel-reason"><Label label={cancelReasonLabel} /></span>
    {/if}
    {#each statusDetails as detail (detail.label)}
      <span class="status-detail">
        <Label label={detail.label} />
        <DatePresenter value={detail.value} kind="link-bordered" size="small" />
      </span>
    {/each}
    <DatePresenter
      value={request.dueDate}
      editable={actions.canEditDueDate}
      labelNull={actionRequest.string.DueDateOptional}
      kind="link-bordered"
      size="small"
      on:change={({ detail }) => void updateDueDate(detail ?? null)}
    />
    {#if request.lastReminderOn !== undefined && request.lastReminderOn !== null}
      <span class="status-detail">
        <Label label={actionRequest.string.LastReminder} />
        <DatePresenter value={request.lastReminderOn} kind="link-bordered" size="small" />
      </span>
    {/if}
    {#if skippedReminderOn != null}
      <span class="status-detail">
        <Label label={actionRequest.string.LastReminderSkipped} />
        <DatePresenter value={skippedReminderOn} kind="link-bordered" size="small" />
      </span>
    {/if}
    {#if remindersActive && request.status === ActionRequestStatus.Pending}
      <span class="status-detail">
        <Label label={actionRequest.string.RemindersRemaining} params={{ count: remindersRemaining }} />
      </span>
    {:else if canManageReminders}
      <span class="status-detail"><Label label={actionRequest.string.ReminderDisabled} /></span>
    {/if}
  </div>
  {#if canManageReminders}
    <ReminderSettingsEditor
      bind:enabled={reminderEnabled}
      bind:interval={reminderInterval}
      bind:unit={reminderIntervalUnit}
      bind:limit={reminderLimit}
      showScheduleHint={getActionRequestReminderAttemptCount(request) === 0}
      on:change={() => void updateReminders()}
    />
  {/if}
  <div class="request-actions">
    {#if canJump}
      <Button label={actionRequest.string.GoToComment} kind="secondary" size="small" on:click={jump} />
    {/if}
    {#if canManageReminders && remindersActive && remindersRemaining > 0}
      <Button label={actionRequest.string.RemindNow} kind="secondary" size="small" on:click={() => void remindNow()} />
      <Button
        label={actionRequest.string.DisableReminders}
        kind="secondary"
        size="small"
        on:click={() => void disableReminders()}
      />
    {/if}
    {#if actions.canReply}
      <Button label={actionRequest.string.Reply} kind="primary" size="small" on:click={() => void reply()} />
    {/if}
    {#if actions.canComplete}
      <Button
        label={actionRequest.string.Complete}
        kind="secondary"
        size="small"
        on:click={() => void setStatus(ActionRequestStatus.Completed)}
      />
    {/if}
    {#if actions.canReopen}
      {#if recipientIsMember}
        <Button
          label={actionRequest.string.Reopen}
          kind="secondary"
          size="small"
          on:click={() => void setStatus(ActionRequestStatus.Pending)}
        />
      {:else}
        <span class="no-access"><Label label={actionRequest.string.NoAccess} /></span>
      {/if}
    {/if}
    {#if actions.canWithdraw}
      <Button
        label={actionRequest.string.Withdraw}
        kind="secondary"
        size="small"
        on:click={() => void setStatus(ActionRequestStatus.Cancelled)}
      />
    {/if}
  </div>
</article>

<style lang="scss">
  .request-row {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
    padding: 1rem 0;
    border-bottom: 1px solid var(--theme-divider-color);
  }

  .people,
  .details,
  .request-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.75rem;
    min-width: 0;
  }

  .person {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    min-width: 0;
    color: var(--theme-dark-color);
  }

  .status {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    min-height: 2rem;
    padding: 0.25rem 0.5rem;
    border-radius: 0.25rem;
    background: var(--theme-bg-accent-normal);
  }

  .status.pending {
    color: var(--theme-warning-color);
  }

  .status.responded {
    color: var(--theme-primary-color);
  }

  .cancel-reason,
  .no-access,
  .status-detail {
    color: var(--theme-dark-color);
    font-size: 0.8125rem;
    overflow-wrap: anywhere;
  }

  .status-detail {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
  }

  .issue-link {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.25rem;
    min-width: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    text-align: left;

    span {
      overflow-wrap: anywhere;
    }
  }

  button.issue-link {
    cursor: pointer;
  }

  .request-actions :global(button) {
    min-height: 2.75rem;
  }

  @media (max-width: 480px) {
    .people,
    .details {
      align-items: flex-start;
      flex-direction: column;
    }

    .request-actions {
      display: grid;
      grid-template-columns: 1fr;

      :global(button) {
        width: 100%;
        height: auto;
        min-height: 2.75rem;
        white-space: normal;
      }

      :global(.overflow-label) {
        overflow: visible;
        white-space: normal;
        text-overflow: clip;
      }
    }
  }
</style>
