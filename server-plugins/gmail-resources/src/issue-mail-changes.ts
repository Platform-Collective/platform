// SPDX-License-Identifier: EPL-2.0

import type { DocUpdateMessage } from '@hcengineering/activity'
import contact, { formatName, type Person } from '@hcengineering/contact'
import core, { type Ref, type Status } from '@hcengineering/core'
import notification from '@hcengineering/notification'
import { translate, type IntlString } from '@hcengineering/platform'
import type { TriggerControl } from '@hcengineering/server-core'
import { notificationMailMarkupToText } from '@hcengineering/server-notification-resources'
import tracker, { IssuePriority, type Component, type Issue, type Milestone } from '@hcengineering/tracker'
import { previousIssueStatus } from './issue-mail-history'
import { cleanMailLine, mailExcerpt } from './mail-layout'

const priorityLabels: Partial<Record<number, IntlString>> = {
  [IssuePriority.NoPriority]: notification.string.MailPriorityNoPriority,
  [IssuePriority.Urgent]: notification.string.MailPriorityUrgent,
  [IssuePriority.High]: notification.string.MailPriorityHigh,
  [IssuePriority.Medium]: notification.string.MailPriorityMedium,
  [IssuePriority.Low]: notification.string.MailPriorityLow
}

const EVENT_VALUE_FIELDS = new Set(['status', 'priority', 'dueDate', 'startDate', 'estimation', 'description'])

export async function projectIssueChange (
  control: TriggerControl,
  issue: Issue,
  message: DocUpdateMessage,
  canReadHistory: () => Promise<boolean>
): Promise<{ from?: string, to?: string }> {
  const update = message.attributeUpdates
  if (update === undefined || update.isMixin || !Array.isArray(update.set) || update.set.length !== 1) return {}
  const [next] = update.set
  let previous: unknown = update.prevValue
  let recovered = false
  const key = update.attrKey
  const locale = 'en'
  // Safe event values describe the triggering change even if the issue has since advanced.
  // Other fields must still match the value on the issue.
  const current: unknown = Object.getOwnPropertyDescriptor(issue, key)?.value
  if (next !== current && !EVENT_VALUE_FIELDS.has(key)) return {}

  const readValue = async (value: unknown): Promise<string | undefined> => {
    switch (key) {
      case 'status': {
        if (typeof value !== 'string' || value === '') return
        const [status] = await control.findAll(
          control.ctx,
          core.class.Status,
          { _id: value as Ref<Status>, ofAttribute: tracker.attribute.IssueStatus },
          { limit: 1 }
        )
        if (
          recovered &&
          value === previous &&
          status?.space !== issue.space &&
          status?.space !== core.space.Model &&
          status?.space !== core.space.Workspace
        ) {
          return
        }
        return cleanMailLine(status?.name)
      }
      case 'priority': {
        const label = typeof value === 'number' ? priorityLabels[value] : undefined
        return label === undefined ? undefined : await translate(label, {}, locale)
      }
      case 'assignee': {
        // The current assignee belongs to the event. An old account reference may no longer be visible.
        if (value !== next || typeof value !== 'string' || value === '') return
        const [person] = await control.findAll(
          control.ctx,
          contact.class.Person,
          { _id: value as Ref<Person> },
          { limit: 1 }
        )
        return typeof person?.name === 'string'
          ? cleanMailLine(formatName(person.name, control.branding?.lastNameFirst))
          : undefined
      }
      case 'component':
      case 'milestone': {
        if (typeof value !== 'string' || value === '') return
        const options = { limit: 1 }
        const [record] =
          key === 'component'
            ? await control.findAll(
                control.ctx,
                tracker.class.Component,
                { _id: value as Ref<Component>, space: issue.space },
                options
              )
            : await control.findAll(
                control.ctx,
                tracker.class.Milestone,
                { _id: value as Ref<Milestone>, space: issue.space },
                options
              )
        return cleanMailLine(record?.label)
      }
      case 'dueDate':
      case 'startDate':
        return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 8640000000000000
          ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(value)
          : undefined
      case 'estimation':
        return typeof value === 'number' && Number.isFinite(value) && value >= 0
          ? new Intl.NumberFormat(locale, { style: 'unit', unit: 'hour', maximumFractionDigits: 2 }).format(value)
          : undefined
      case 'title':
        return cleanMailLine(value)
      case 'description': {
        if (typeof value !== 'string' || value.length > 24000 || !value.startsWith('{')) return
        const type = control.hierarchy.findAttribute(issue._class, key)?.type._class
        if (type !== core.class.TypeMarkup && type !== core.class.TypeCollaborativeDoc) return
        return mailExcerpt(notificationMailMarkupToText(value), 500)
      }
    }
  }

  const to = await readValue(next)
  if (to === undefined) return {}
  // BSON can store an absent activity value as null.
  if (
    key === 'status' &&
    previous == null &&
    typeof next === 'string' &&
    typeof message.txId === 'string' &&
    message.txId !== '' &&
    (await canReadHistory())
  ) {
    previous = await previousIssueStatus(control, issue, message.txId, next)
    recovered = true
  }
  const from =
    previous === next ? undefined : await (recovered ? readValue(previous).catch(() => undefined) : readValue(previous))
  return { from, to }
}
