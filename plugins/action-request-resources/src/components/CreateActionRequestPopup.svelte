<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import actionRequest, {
    ActionRequestStatus,
    DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS,
    resolveActionRequestReminderSettings,
    type ActionRequestReminderUnit
  } from '@hcengineering/action-request'
  import type { ChatMessage } from '@hcengineering/chunter'
  import contact, { type Employee, type Person } from '@hcengineering/contact'
  import type { DocumentQuery, Ref, Timestamp } from '@hcengineering/core'
  import { Card, getClient } from '@hcengineering/presentation'
  import { UserBoxList } from '@hcengineering/contact-resources'
  import tracker, { type Issue } from '@hcengineering/tracker'
  import { DatePresenter, Label } from '@hcengineering/ui'
  import { onMount } from 'svelte'
  import { withoutOpenActionRequests } from '../duplicates'
  import { hasProjectAccess } from '../recipients'
  import { showActionRequestError } from '../errors'
  import { createActionRequests, getCurrentPersonRef, getMentionedPersons } from '../utils'
  import ReminderSettingsEditor from './ReminderSettingsEditor.svelte'

  export let message: ChatMessage

  const client = getClient()
  const hierarchy = client.getHierarchy()
  let issue: Issue | undefined
  let requester: Ref<Person> | undefined
  let recipients: Array<Ref<Person>> = []
  let mentioned: Array<Ref<Person>> = []
  let docQuery: DocumentQuery<Employee> = { active: true, _id: { $in: [] } }
  let dueDate: Timestamp | null = null
  let reminderEnabled = DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderEnabled
  let reminderInterval = DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderInterval
  let reminderIntervalUnit: ActionRequestReminderUnit = DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderIntervalUnit
  let reminderLimit = DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderLimit
  let droppedRecipients = 0
  let alreadyRequested = 0
  let ready = false
  let loadFailed = false
  let submissionFailed = false

  onMount(async () => {
    try {
      requester = await getCurrentPersonRef(client)
      const target = await client.findOne(message.attachedToClass, { _id: message.attachedTo })
      if (target !== undefined && hierarchy.isDerived(target._class, tracker.class.Issue)) {
        issue = target as Issue
        const rawMentions = getMentionedPersons(
          message.message,
          (objectClass) => hierarchy.isDerived(objectClass, contact.class.Person),
          requester !== undefined ? [requester] : []
        )
        const project = await client.findOne(tracker.class.Project, { _id: issue.space })
        if (project !== undefined && requester !== undefined) {
          const [employees, openRequests, workspaceSettings] = await Promise.all([
            client.findAll(contact.mixin.Employee, { active: true }),
            client.findAll(actionRequest.class.ActionRequest, {
              message: message._id,
              status: { $in: [ActionRequestStatus.Pending, ActionRequestStatus.Responded] }
            }),
            client.findOne(actionRequest.class.WorkspaceActionRequestSettings, {
              _id: actionRequest.ids.WorkspaceActionRequestSettings
            })
          ])
          const settings = resolveActionRequestReminderSettings({}, workspaceSettings)
          reminderEnabled = settings.reminderEnabled
          reminderInterval = settings.reminderInterval
          reminderIntervalUnit = settings.reminderIntervalUnit
          reminderLimit = settings.reminderLimit
          const accessible = employees.filter(
            (employee) => employee._id !== requester && hasProjectAccess(project, employee)
          )
          const accessibleIds = new Set<string>(accessible.map(({ _id }) => _id))
          const accessibleMentions = rawMentions.filter((person) => accessibleIds.has(person))
          mentioned = withoutOpenActionRequests(accessibleMentions, openRequests)
          droppedRecipients = rawMentions.length - accessibleMentions.length
          alreadyRequested = accessibleMentions.length - mentioned.length
          recipients = [...mentioned]
          const available = withoutOpenActionRequests(
            accessible.map(({ _id }) => _id),
            openRequests
          )
          docQuery = { active: true, _id: { $in: available } }
        }
      }
    } catch (error: unknown) {
      loadFailed = true
      await showActionRequestError(actionRequest.string.LoadFailed, error)
    } finally {
      ready = true
    }
  })

  async function create(): Promise<void> {
    if (submissionFailed || issue === undefined || requester === undefined) return
    try {
      await createActionRequests(
        client,
        issue,
        message._id,
        requester,
        recipients,
        mentioned,
        dueDate,
        {
          reminderEnabled,
          reminderInterval,
          reminderIntervalUnit,
          reminderLimit
        }
      )
    } catch (error) {
      submissionFailed = true
      await showActionRequestError(actionRequest.string.CreateFailed, error)
      throw error
    }
  }
</script>

<Card
  label={actionRequest.string.RequestResponse}
  okAction={create}
  okLabel={actionRequest.string.RequestResponse}
  canSave={ready && !submissionFailed && issue !== undefined && requester !== undefined && recipients.length > 0}
  width="medium"
  on:close
>
  {#if loadFailed}
    <Label label={actionRequest.string.LoadFailed} />
  {:else if ready && issue === undefined}
    <Label label={actionRequest.string.IssueNotFound} />
  {:else}
    <div class="recipients">
      <Label label={actionRequest.string.RecipientsHint} />
    </div>
    {#if droppedRecipients > 0}
      <div class="recipients warning" role="status">
        <Label label={actionRequest.string.RecipientsWithoutAccess} params={{ count: droppedRecipients }} />
      </div>
    {/if}
    {#if alreadyRequested > 0}
      <div class="recipients" role="status">
        <Label label={actionRequest.string.AlreadyRequested} params={{ count: alreadyRequested }} />
      </div>
    {/if}
    <UserBoxList
      _class={contact.mixin.Employee}
      bind:items={recipients}
      {docQuery}
      label={actionRequest.string.Assignee}
      emptyLabel={actionRequest.string.SelectRecipients}
      kind="regular"
      size="large"
      width="100%"
    />
    <DatePresenter
      bind:value={dueDate}
      editable
      labelNull={actionRequest.string.DueDateOptional}
      kind="regular"
      size="large"
    />
    <ReminderSettingsEditor
      bind:enabled={reminderEnabled}
      bind:interval={reminderInterval}
      bind:unit={reminderIntervalUnit}
      bind:limit={reminderLimit}
    />
  {/if}
</Card>

<style lang="scss">
  .recipients {
    margin-bottom: 0.75rem;
    color: var(--theme-dark-color);
    overflow-wrap: anywhere;
  }

  .warning {
    color: var(--theme-warning-color);
  }
</style>
