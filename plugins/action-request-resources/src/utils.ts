// SPDX-License-Identifier: EPL-2.0

import actionRequest, {
  ActionRequestStatus,
  type ActionRequest,
  type ActionRequestReminderSettings,
  type ActionRequestTarget
} from '@hcengineering/action-request'
import contact, { type Person } from '@hcengineering/contact'
import {
  generateId,
  getCurrentAccount,
  type Class,
  type Client,
  type Doc,
  type Markup,
  type Ref,
  type Timestamp,
  type TxOperations
} from '@hcengineering/core'
import { extractReferences, markupToJSON } from '@hcengineering/text-core'
import type { Issue } from '@hcengineering/tracker'
import type { ActivityMessage } from '@hcengineering/activity'

export function getMentionedPersons (
  markup: Markup,
  isPerson: (objectClass: Ref<Class<Doc>>) => boolean,
  excluded: Array<Ref<Person>> = []
): Array<Ref<Person>> {
  return extractReferences(markupToJSON(markup))
    .filter(
      (reference) =>
        isPerson(reference.objectClass) &&
        reference.objectId !== contact.mention.Everyone &&
        reference.objectId !== contact.mention.Here &&
        !excluded.includes(reference.objectId as Ref<Person>)
    )
    .map((reference) => reference.objectId as Ref<Person>)
}

export async function getCurrentPersonRef (client: Client): Promise<Ref<Person> | undefined> {
  const person = await client.findOne(contact.class.Person, { personUuid: getCurrentAccount().uuid })
  return person?._id
}

export async function createActionRequests (
  client: TxOperations,
  issue: Issue,
  message: Ref<ActivityMessage>,
  requester: Ref<Person>,
  assignees: Array<Ref<Person>>,
  mentioned: Array<Ref<Person>>,
  dueDate: Timestamp | null,
  reminderSettings: ActionRequestReminderSettings = {}
): Promise<Array<Ref<ActionRequest>>> {
  const recipients = assignees.filter(
    (assignee, index) => assignee !== requester && assignees.indexOf(assignee) === index
  )
  if (recipients.length === 0) return []

  const operations = client.apply(undefined, 'action-request.create')
  const ids: Array<Ref<ActionRequest>> = []
  for (const assignee of recipients) {
    const id = generateId<ActionRequest>()
    ids.push(id)
    await operations.addCollection<ActionRequestTarget, ActionRequest>(
      actionRequest.class.ActionRequest,
      issue.space,
      issue._id,
      actionRequest.mixin.ActionRequestTarget,
      'actionRequests',
      {
        kind: 'response',
        requester,
        assignee,
        status: ActionRequestStatus.Pending,
        message,
        viaMention: mentioned.includes(assignee),
        dueDate,
        ...reminderSettings
      },
      id
    )
  }
  const result = await operations.commit()
  if (!result.result) throw new Error('Action request commit was rejected')
  return ids
}
