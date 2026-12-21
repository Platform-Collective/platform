<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import actionRequest from '@hcengineering/action-request'
  import type { ChatMessage, ChatMessageCreatedEvent, RegisterChatMessageCreatedHandler } from '@hcengineering/chunter'
  import contact, { type Person } from '@hcengineering/contact'
  import { generateId, type Doc, type Markup, type Ref, type Timestamp } from '@hcengineering/core'
  import { getClient } from '@hcengineering/presentation'
  import tracker from '@hcengineering/tracker'
  import { DatePresenter, IconInfo, Label, Toggle, tooltip, deviceOptionsStore } from '@hcengineering/ui'
  import { onDestroy } from 'svelte'
  import { consumeResponseRequest, retryResponseRequest } from '../input-state'
  import { showActionRequestError } from '../errors'
  import { createActionRequests, getCurrentPersonRef, getMentionedPersons } from '../utils'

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

  $: visible = chatMessage === undefined && hierarchy.isDerived(object._class, tracker.class.Issue)
  $: recipients =
    requester === undefined
      ? []
      : getMentionedPersons(content, (objectClass) => hierarchy.isDerived(objectClass, contact.class.Person), [
          requester
        ])
  $: if (object._id !== targetId) {
    targetId = object._id
    required = false
    dueDate = null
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
    const assignees = getMentionedPersons(
      consumed.message,
      (objectClass) => hierarchy.isDerived(objectClass, contact.class.Person),
      [currentRequester]
    )
    if (assignees.length === 0) return
    void createActionRequests(
      client,
      consumed.issue,
      consumed.messageId,
      currentRequester,
      assignees,
      assignees,
      consumed.dueDate
    ).catch((error: unknown) => {
      if (object._id === consumed.issue._id) {
        const retry = retryResponseRequest(consumed)
        required = retry.required
        dueDate = retry.dueDate
      }
      void showActionRequestError(actionRequest.string.CreateFailed, error)
    })
  })

  onDestroy(unregister)
</script>

{#if visible}
  <div class="action-request-input">
    <div class="response-row">
      <div class="response-required" use:tooltip={{ label: actionRequest.string.ResponseRequiredTooltip }}>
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
          <Label label={actionRequest.string.MentionedRecipients} params={{ count: recipients.length }} />
        </span>
        <DatePresenter
          bind:value={dueDate}
          editable
          labelNull={actionRequest.string.DueDateOptional}
          kind="link-bordered"
          size="small"
        />
      </div>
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
</style>
