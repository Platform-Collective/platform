<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import actionRequest, {
    DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS,
    resolveActionRequestReminderSettings,
    type ActionRequestReminderSettings
  } from '@hcengineering/action-request'
  import type { ChatMessage, ChatMessageCreatedEvent, RegisterChatMessageCreatedHandler } from '@hcengineering/chunter'
  import contact, { type Person } from '@hcengineering/contact'
  import { generateId, type Doc, type Markup, type Ref, type Space, type Timestamp } from '@hcengineering/core'
  import { getClient } from '@hcengineering/presentation'
  import tracker from '@hcengineering/tracker'
  import { DatePresenter, IconInfo, Label, Toggle, tooltip, deviceOptionsStore } from '@hcengineering/ui'
  import { onDestroy } from 'svelte'
  import { consumeResponseRequest, retryResponseRequest, type ConsumedResponseRequest } from '../input-state'
  import { showActionRequestError, showExcludedRecipients } from '../errors'
  import { findEligibleRecipients, type EligibleRecipients } from '../recipients'
  import { createActionRequests, getCurrentPersonRef, getMentionedPersons } from '../utils'
  import ReminderSettingsEditor from './ReminderSettingsEditor.svelte'

  export let object: Doc
  export let content: Markup
  export let chatMessage: ChatMessage | undefined = undefined
  export let onMessageCreated: RegisterChatMessageCreatedHandler

  const client = getClient()
  const hierarchy = client.getHierarchy()
  const labelId = `response-required-${generateId()}`
  const hintId = `${labelId}-hint`
  const infoId = `${labelId}-info`
  // Touch screens have no hover, so phones get a tap-to-open explanation instead of the tooltip.
  let infoOpen = false
  let requester: Ref<Person> | undefined
  let required = false
  let dueDate: Timestamp | null = null
  let targetId = object._id
  let eligible: EligibleRecipients = { recipients: [], excluded: 0 }
  let eligibleKey = ''
  let reminderDefaults = DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS
  let reminderSettings = { ...reminderDefaults }
  let loadingReminderDefaults = false
  let reminderDefaultsLoaded = false

  $: visible = chatMessage === undefined && hierarchy.isDerived(object._class, tracker.class.Issue)
  $: mentioned =
    requester === undefined
      ? []
      : getMentionedPersons(content, (objectClass) => hierarchy.isDerived(objectClass, contact.class.Person), [
          requester
        ])
  $: if (required) {
    void updateEligible(object.space, mentioned)
    void loadReminderDefaults()
  }
  $: if (object._id !== targetId) {
    targetId = object._id
    required = false
    dueDate = null
    reminderSettings = { ...reminderDefaults }
  }

  async function updateEligible(space: Ref<Space>, persons: Array<Ref<Person>>): Promise<void> {
    // The content changes on every keystroke, the mentioned people rarely do.
    const key = [space, ...persons].join()
    if (key === eligibleKey) return
    eligibleKey = key
    try {
      const result = await findEligibleRecipients(client, space, persons)
      if (key === eligibleKey) eligible = result
    } catch (error: unknown) {
      if (key === eligibleKey) eligibleKey = ''
      await showActionRequestError(actionRequest.string.LoadFailed, error)
    }
  }

  async function loadReminderDefaults(): Promise<void> {
    if (reminderDefaultsLoaded || loadingReminderDefaults) return
    loadingReminderDefaults = true
    try {
      const workspace = await client.findOne(actionRequest.class.WorkspaceActionRequestSettings, {
        _id: actionRequest.ids.WorkspaceActionRequestSettings
      })
      reminderDefaults = resolveActionRequestReminderSettings({}, workspace)
      reminderSettings = { ...reminderDefaults }
      reminderDefaultsLoaded = true
    } catch (error: unknown) {
      await showActionRequestError(actionRequest.string.LoadFailed, error)
    } finally {
      loadingReminderDefaults = false
    }
  }

  async function requestResponses(
    consumed: ConsumedResponseRequest,
    from: Ref<Person>,
    settings: ActionRequestReminderSettings
  ): Promise<void> {
    const persons = getMentionedPersons(
      consumed.message,
      (objectClass) => hierarchy.isDerived(objectClass, contact.class.Person),
      [from]
    )
    const { recipients, excluded } = await findEligibleRecipients(client, consumed.issue.space, persons)
    await createActionRequests(
      client,
      consumed.issue,
      consumed.messageId,
      from,
      recipients,
      recipients,
      consumed.dueDate,
      settings
    )
    if (excluded > 0) await showExcludedRecipients()
  }

  void getCurrentPersonRef(client)
    .then((person) => {
      requester = person
    })
    .catch((error: unknown) => {
      void showActionRequestError(actionRequest.string.LoadFailed, error)
    })

  const unregister = onMessageCreated((event: ChatMessageCreatedEvent) => {
    const draft = { required, dueDate }
    const consumed = consumeResponseRequest(draft, event, object._id)
    required = draft.required
    dueDate = draft.dueDate
    if (consumed === undefined) return
    const currentRequester = requester
    if (currentRequester === undefined) return
    const submittedSettings = { ...reminderSettings }
    reminderSettings = { ...reminderDefaults }
    void requestResponses(consumed, currentRequester, submittedSettings).catch((error: unknown) => {
      if (object._id === consumed.issue._id) {
        const retry = retryResponseRequest(consumed)
        required = retry.required
        dueDate = retry.dueDate
        reminderSettings = submittedSettings
      }
      void showActionRequestError(actionRequest.string.CreateFailed, error)
    })
  })

  onDestroy(unregister)
</script>

{#if visible}
  <div class="action-request-input">
    <div class="response-row">
      <div
        class="response-required"
        use:tooltip={{
          label: $deviceOptionsStore.minWidth ? undefined : actionRequest.string.ResponseRequiredTooltip
        }}
      >
        <span id={labelId}><Label label={actionRequest.string.ResponseRequired} /></span>
        <span id={hintId} hidden><Label label={actionRequest.string.ResponseRequiredTooltip} /></span>
        <Toggle inputLabelledBy={labelId} inputDescribedBy={hintId} bind:on={required} />
      </div>
      {#if $deviceOptionsStore.minWidth}
        <button
          type="button"
          class="info-button"
          aria-expanded={infoOpen}
          aria-controls={infoId}
          on:click={() => (infoOpen = !infoOpen)}
        >
          <IconInfo size="small" />
          <span class="visually-hidden"><Label label={actionRequest.string.ResponseRequiredInfo} /></span>
        </button>
      {/if}
    </div>
    {#if $deviceOptionsStore.minWidth && infoOpen}
      <div id={infoId} class="info-note" role="note">
        <Label label={actionRequest.string.ResponseRequiredTooltip} />
      </div>
    {/if}
    {#if required}
      <div class="options">
        <span class="recipients">
          <Label label={actionRequest.string.MentionedRecipients} params={{ count: eligible.recipients.length }} />
        </span>
        <DatePresenter
          bind:value={dueDate}
          editable
          labelNull={actionRequest.string.DueDateOptional}
          kind="link-bordered"
          size="small"
        />
      </div>
      <ReminderSettingsEditor
        bind:enabled={reminderSettings.reminderEnabled}
        bind:interval={reminderSettings.reminderInterval}
        bind:unit={reminderSettings.reminderIntervalUnit}
        bind:limit={reminderSettings.reminderLimit}
        disabled={loadingReminderDefaults}
        showScheduleHint
      />
      {#if eligible.excluded > 0}
        <div class="recipients warning" role="status">
          <Label label={actionRequest.string.RecipientsWithoutAccess} />
        </div>
      {/if}
    {/if}
  </div>
{/if}

<style lang="scss">
  .action-request-input {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
    max-width: 100%;
  }

  .response-row {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    min-width: 0;
  }

  .info-button {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    min-width: 44px;
    min-height: 44px;
    padding: 0;
    border: 0;
    border-radius: 0.5rem;
    background: transparent;
    color: var(--theme-content-color);
    cursor: pointer;

    &:focus-visible {
      outline: 2px solid var(--primary-edit-border-color);
      outline-offset: 2px;
    }
  }

  .info-note {
    padding: 0.5rem 0.75rem;
    border: 1px solid var(--theme-strong-border-color, var(--theme-halfcontent-color));
    border-radius: 0.5rem;
    color: var(--theme-content-color);
    font-size: 0.875rem;
    overflow-wrap: anywhere;
  }

  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .response-required {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    overflow-wrap: anywhere;

    :global(.chBox:focus-visible + .toggle-switch) {
      outline: 2px solid var(--primary-edit-border-color);
      outline-offset: 2px;
    }
  }

  .action-request-input .response-required > :global(label.toggle) {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    min-width: 44px;
    min-height: 44px;
  }

  .options {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.75rem;
    min-width: 0;
  }

  .recipients {
    color: var(--theme-dark-color);
    font-size: 0.75rem;
    overflow-wrap: anywhere;
  }

  .warning {
    color: var(--theme-warning-color);
  }
</style>
