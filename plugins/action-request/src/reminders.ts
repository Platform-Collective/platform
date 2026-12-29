// SPDX-License-Identifier: EPL-2.0

import type { Ref } from '@hcengineering/core'
import {
  ActionRequestStatus,
  DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS,
  MAX_ACTION_REQUEST_REMINDERS,
  MAX_ACTION_REQUEST_REMINDER_INTERVAL,
  type ActionRequest,
  type ActionRequestReminderSettings
} from './index'

export interface ActionRequestReminderSlot {
  sequence: number
  targetDate: number
}

export interface ActionRequestReminderMessage extends ActionRequestReminderSlot {
  kind: 'actionRequestReminder'
  id: string
  requestId: Ref<ActionRequest>
  scheduleId?: string
}

export interface ActionRequestReminderTimer {
  type: 'schedule'
  id: string
  targetDate: number
  topic: 'scheduledNotification'
  data: ActionRequestReminderMessage
}

function encodeTimerSegment (value: string): string {
  // The scheduler cancels by ILIKE. Encoding preserves case and excludes LIKE wildcards.
  return value
    .split('')
    .map((character) => character.charCodeAt(0).toString(16).padStart(4, '0'))
    .join('')
}

export function actionRequestReminderPrefix (requestId: Ref<ActionRequest>, revision?: string): string {
  const request = `actionRequestReminder:${encodeTimerSegment(requestId)}:`
  return revision === undefined ? request : `${request}${encodeTimerSegment(revision)}:`
}

export function actionRequestReminderTimers (
  request: ActionRequest,
  workspace: ActionRequestReminderSettings | undefined,
  now: number
): ActionRequestReminderTimer[] {
  return getActionRequestReminderSchedule(request, workspace, now).map(({ sequence, targetDate }) => {
    const revision = request.reminderScheduleId
    const id = `${actionRequestReminderPrefix(request._id, revision)}${sequence}:${targetDate}`
    return {
      type: 'schedule',
      id,
      targetDate,
      topic: 'scheduledNotification',
      data: {
        kind: 'actionRequestReminder',
        id,
        requestId: request._id,
        ...(revision === undefined ? {} : { scheduleId: revision }),
        sequence,
        targetDate
      }
    }
  })
}

const HOUR = 60 * 60 * 1000

export function actionRequestReminderInterval (settings: Required<ActionRequestReminderSettings>): number {
  return settings.reminderInterval * (settings.reminderIntervalUnit === 'hours' ? HOUR : 24 * HOUR)
}

export function resolveActionRequestReminderSettings (
  request: ActionRequestReminderSettings,
  workspace?: ActionRequestReminderSettings
): Required<ActionRequestReminderSettings> {
  return {
    reminderEnabled:
      request.reminderEnabled ?? workspace?.reminderEnabled ?? DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderEnabled,
    reminderInterval:
      request.reminderInterval ??
      workspace?.reminderInterval ??
      DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderInterval,
    reminderIntervalUnit:
      request.reminderIntervalUnit ??
      workspace?.reminderIntervalUnit ??
      DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderIntervalUnit,
    reminderLimit:
      request.reminderLimit ?? workspace?.reminderLimit ?? DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS.reminderLimit
  }
}

export function getActionRequestReminderAttemptCount (
  request: Pick<ActionRequest, 'reminderAttempts' | 'remindersSent'>
): number {
  return Math.max(0, request.reminderAttempts ?? 0, request.remindersSent ?? 0)
}

export function getActionRequestReminderSchedule (
  request: ActionRequest,
  workspace: ActionRequestReminderSettings | undefined,
  now: number,
  scheduledOn?: number
): ActionRequestReminderSlot[] {
  if (request.status !== ActionRequestStatus.Pending) return []
  const settings = resolveActionRequestReminderSettings(request, workspace)
  if (
    !settings.reminderEnabled ||
    !Number.isSafeInteger(settings.reminderInterval) ||
    settings.reminderInterval <= 0 ||
    settings.reminderInterval > MAX_ACTION_REQUEST_REMINDER_INTERVAL ||
    !Number.isSafeInteger(settings.reminderLimit) ||
    settings.reminderLimit > MAX_ACTION_REQUEST_REMINDERS
  ) {
    return []
  }

  const attempts = getActionRequestReminderAttemptCount(request)
  if (attempts >= settings.reminderLimit) return []
  const interval = actionRequestReminderInterval(settings)
  const createdOn = request.createdOn ?? request.modifiedOn
  const lastAttemptOn = request.lastReminderAttemptOn ?? request.lastReminderOn ?? request.dueDate ?? createdOn
  const planned = attempts === 0 ? (request.dueDate ?? createdOn + interval) : lastAttemptOn + interval
  const requested = request.reminderRequestedOn
  const firstTarget =
    scheduledOn ?? (requested != null ? Math.max(now, requested) : planned > now ? planned : now + interval)

  const result: ActionRequestReminderSlot[] = []
  for (let sequence = attempts + 1; sequence <= settings.reminderLimit; sequence++) {
    const targetDate = firstTarget + (sequence - attempts - 1) * interval
    if (!Number.isFinite(new Date(targetDate).getTime())) break
    result.push({ sequence, targetDate })
  }
  return result
}
